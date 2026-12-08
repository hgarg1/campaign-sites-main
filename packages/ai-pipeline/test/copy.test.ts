import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { CONSENT, findPlaceholders, parseSiteSpec, type SiteSpec } from '@campaignsites/site-spec';
// Test-only: the wizard templates are the drafts the pipeline starts from.
import { instantiateTemplate, listTemplates } from '../../site-components/src/templates';

const db = vi.hoisted(() => ({
  systemConfig: { findUnique: vi.fn() },
  lLMLog: { create: vi.fn() },
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock('@campaignsites/database', () => ({
  prisma: db,
  Prisma: { Decimal: class { constructor(private v: string) {} toString() { return this.v; } } },
}));

import {
  assembleGenerated,
  auditRules,
  draftProposal,
  finalizePlan,
  headlineEmphasis,
  sectionKey,
  volunteerDestination,
  writeSection,
  type CampaignFacts,
  type DraftPage,
  type PlannedSection,
  type SectionBrief,
  type WriteResult,
} from '../src';
import { clearModelConfigCache } from '../src/models';
import { copyAnswer, HERO_ANSWER, scriptedModel } from './fixtures/scripted-models';

beforeEach(() => {
  vi.clearAllMocks();
  clearModelConfigCache();
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.lLMLog.create.mockImplementation(async () => ({ id: `log_${db.lLMLog.create.mock.calls.length}` }));
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

const FACTS: CampaignFacts = {
  candidateName: { value: 'Jordan Rivera', source: 'form' },
  office: { value: 'State Senate', source: 'form' },
  district: { value: 'District 14', source: 'brief', quote: 'District 14' },
  electionDate: { value: '2026-11-03', source: 'brief', quote: 'November 3, 2026' },
  committeeName: null,
  bio: { value: 'Jordan Rivera taught science in Millbrook for twelve years.', source: 'brief', quote: 'taught science' },
  issues: [
    { title: 'Schools', summary: 'Fully fund public schools.', source: 'brief', quote: 'fund public schools' },
    { title: 'Water', summary: 'Replace lead pipes.', source: 'brief', quote: 'lead pipes' },
    { title: 'Jobs', summary: 'Train workers for clean energy jobs.', source: 'brief', quote: 'clean energy jobs' },
  ],
};
const SITE = {
  name: 'Jordan for Senate',
  candidateName: 'Jordan Rivera',
  office: 'State Senate',
  district: 'District 14',
  electionDate: '2026-11-03',
  contactEmail: null,
  volunteerHref: '/volunteer',
};

const usage = { inputTokens: { total: 500, noCache: 500, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 120, text: 120, reasoning: 0 } };
function answering(...answers: unknown[]) {
  let n = 0;
  return new MockLanguageModelV4({
    modelId: 'anthropic/claude-opus-5.5',
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify(answers[Math.min(n++, answers.length - 1)]) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage,
      warnings: [],
      providerMetadata: { gateway: { cost: '0.01' } },
    }),
  });
}
const sent = (model: MockLanguageModelV4, i: number) => JSON.stringify(model.doGenerateCalls[i].prompt);

const planned = (over: Partial<PlannedSection>): PlannedSection => ({ mode: 'fill', from: null, type: 'hero', variant: 'statement', background: 'brand', media: [], ...over });
const brief = (section: PlannedSection, over: Partial<SectionBrief> = {}): SectionBrief => ({
  page: { slug: '', title: 'Home' },
  section,
  original: null,
  facts: FACTS,
  site: SITE,
  description: null,
  assets: [{ id: 'p'.repeat(24), kind: 'portrait', alt: '', width: 900, height: 1200 }],
  ...over,
});
const ctx = { buildJobId: 'job_b', organizationId: 'org_1' };

const HERO = HERO_ANSWER;

describe('writeSection', () => {
  it('writes a hero with options; buttons and photos come from code, not the model', async () => {
    const model = answering(HERO);
    const r = await writeSection(ctx, brief(planned({ variant: 'splitPortrait', background: 'surface', cta: 'volunteer', media: ['p'.repeat(24)] })), { model });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(r.section).toMatchObject({
      type: 'hero',
      variant: 'splitPortrait',
      style: { background: 'surface' },
      content: {
        headline: 'A teacher for District 14',
        primaryCta: { label: 'Volunteer', target: 'volunteer' },
        secondaryCta: { label: 'Donate', target: 'donate' },
        media: { src: `asset:${'p'.repeat(24)}`, alt: 'Jordan Rivera', kind: 'portrait' },
      },
    });
    expect(r.heroOptions).toHaveLength(2);
    expect(r.pageDescription).toContain('Jordan Rivera');
    expect(r).toMatchObject({ attempts: 1, logIds: ['log_1'] });
    expect(db.lLMLog.create.mock.calls[0][0].data).toMatchObject({ stage: 'generate', buildJobId: 'job_b' });
    expect(sent(model, 0)).toContain('<untrusted_data source=\\"campaign_facts\\">');
  });

  it('offers a Volunteer button only when the site has somewhere to send volunteers (PW-221)', async () => {
    const hero = async (volunteerHref: string | null, cta: 'volunteer' | 'donate' = 'volunteer') => {
      const r = await writeSection(ctx, brief(planned({ cta }), { site: { ...SITE, volunteerHref } }), { model: answering(HERO) });
      if (!r.ok) throw new Error('unreachable');
      return r.section.content as Record<string, unknown>;
    };
    const nowhere = await hero(null);
    expect(nowhere.primaryCta).toEqual({ label: 'Donate', target: 'donate' });
    expect(nowhere).not.toHaveProperty('secondaryCta');
    // A page with a volunteer form: the button goes there.
    expect((await hero('/get-involved', 'donate')).secondaryCta).toEqual({ label: 'Volunteer', target: 'volunteer', href: '/get-involved' });
    // A link in Integrations or a /volunteer page: the renderer resolves it.
    expect((await hero('https://www.mobilize.us/jordan', 'donate')).secondaryCta).toEqual({ label: 'Volunteer', target: 'volunteer' });
    expect((await hero('/volunteer')).primaryCta).toEqual({ label: 'Volunteer', target: 'volunteer' });
  });

  it('finds where volunteers go: the Integrations link, a /volunteer page, or a page with a volunteer form', () => {
    const form = { content: { formKind: 'volunteer' } };
    const pages = [
      { slug: '', sections: [{ content: { headline: 'x' } }] },
      { slug: 'get-involved', sections: [form] },
    ];
    expect(volunteerDestination({ volunteerHref: 'https://www.mobilize.us/jordan' }, pages)).toBe('https://www.mobilize.us/jordan');
    expect(volunteerDestination({}, [...pages, { slug: 'volunteer', sections: [] }])).toBe('/volunteer');
    expect(volunteerDestination(undefined, pages)).toBe('/get-involved');
    expect(volunteerDestination({ volunteerHref: '  ' }, pages.slice(0, 1))).toBeNull();
  });

  it('counts down to the election date it was given', async () => {
    const r = await writeSection(ctx, brief(planned({ variant: 'countdown', background: 'deep' })), { model: answering({ ...HERO, countdownLabel: 'Until election day' }) });
    expect(r.ok && r.section.content).toMatchObject({ countdownTo: '2026-11-03', countdownLabel: 'Until election day' });
  });

  it('sends copy that breaks a limit back with what was wrong, and uses the fix', async () => {
    const long = { ...HERO, options: [{ ...HERO.options[0], headline: 'x'.repeat(80) }, HERO.options[1]] };
    const model = answering(long, HERO);
    const r = await writeSection(ctx, brief(planned({})), { model });
    expect(r).toMatchObject({ ok: true, attempts: 2, logIds: ['log_1', 'log_2'] });
    expect(sent(model, 1)).toContain('Your previous version had these problems');
    expect(sent(model, 1)).toContain('headline: statement allows 70 characters here (got 80)');
  });

  it('checks every hero option, since the campaign may pick any', async () => {
    const model = answering({ ...HERO, options: [HERO.options[0], { eyebrow: null, headline: 'y'.repeat(95), emphasis: null, subhead: null }] }, HERO);
    const r = await writeSection(ctx, brief(planned({})), { model });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(sent(model, 1)).toContain('option 2: headline');
  });

  it('gives up after three tries, naming the section and the problem', async () => {
    const model = answering({ ...HERO, options: [{ eyebrow: null, headline: 'x'.repeat(200), emphasis: null, subhead: null }, { eyebrow: null, headline: 'y'.repeat(200), emphasis: null, subhead: null }] });
    const r = await writeSection(ctx, brief(planned({})), { model });
    expect(r).toMatchObject({ ok: false, attempts: 3 });
    if (r.ok) throw new Error('unreachable');
    expect(r.error).toMatch(/^the hero section \(statement\) on the home page did not fit its layout after 3 tries/);
    expect(r.logIds).toHaveLength(3);
  });

  it('retries an answer in the wrong shape', async () => {
    const r = await writeSection(ctx, brief(planned({})), { model: answering({ nope: true }, HERO) });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
  });

  it('writes one issue per stated priority, within the variant range', async () => {
    const items = FACTS.issues.map((i) => ({ title: i.title, summary: i.summary, icon: 'school', body: null, points: null }));
    const model = answering({ heading: 'Where I stand', intro: null, items });
    const r = await writeSection(ctx, brief(planned({ type: 'issues', variant: 'cardGrid', background: 'alt' })), { model });
    expect(r.ok && (r.section.content as { items: unknown[] }).items).toHaveLength(3);
    expect(sent(model, 0)).toContain('exactly 3 items');
  });

  it('uses the platform consent wording and the draft form kind for sign-ups', async () => {
    const r = await writeSection(
      ctx,
      brief(planned({ type: 'signup', variant: 'inline', background: 'accent' }), { original: { type: 'signup', variant: 'card', content: { formKind: 'volunteer' } } }),
      { model: answering({ heading: 'Join the team', body: null, submitLabel: 'Sign up' }) },
    );
    expect(r.ok && r.section.content).toMatchObject({ formKind: 'volunteer', consent: { email: CONSENT.signup }, interests: expect.any(Array) });
  });

  it('rewrites the template text of a layout, keeping its structure', async () => {
    const original = {
      type: 'layout',
      variant: 'zigzag',
      content: { heading: '[How we win]', cards: [1, 2, 3].map((n) => ({ kind: 'text', eyebrow: `[Step ${n}]`, heading: `[Heading ${n}]`, body: '[Body]' })) },
    };
    const texts = ['How we win', 'Step 1', 'Talk to neighbors', 'Knock on doors.', 'Step 2', 'Fund the field', 'Small gifts pay for it.', 'Step 3', 'Turn out the vote', 'Reach every voter.'];
    const model = answering({ texts });
    const r = await writeSection(ctx, brief(planned({ type: 'layout', variant: 'zigzag', background: 'surface', from: 1 }), { original }), { model });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(findPlaceholders({ pages: [{ sections: [r.section] }] } as unknown as SiteSpec)).toEqual([]);
    expect((r.section.content as { cards: Array<{ heading: string }> }).cards[0].heading).toBe('Talk to neighbors');
    expect(sent(model, 0)).toContain('cards[0].heading: [Heading 1]');
  });

  it('writes a layout the plan chose: the model writes the words, code places photos, the countdown and the button', async () => {
    const photo = 'p'.repeat(24);
    const words = {
      eyebrow: null,
      heading: 'What Jordan will do',
      intro: null,
      cards: [
        { eyebrow: null, heading: 'Fund schools', body: 'Fully fund public schools.', icon: 'school' },
        { eyebrow: null, heading: 'Replace lead pipes', body: 'Clean water in every home.', icon: 'not-an-icon' },
        { eyebrow: null, heading: 'Clean energy jobs', body: 'Train workers for them.', icon: null },
        { eyebrow: null, heading: 'Stand with Jordan', body: null, icon: null },
      ],
    };
    const model = answering(words);
    const r = await writeSection(ctx, brief(planned({ type: 'layout', variant: 'bento', background: 'deep', media: [photo], role: 'priorities' })), { model });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) throw new Error('unreachable');
    const cards = (r.section.content as { cards: Array<Record<string, unknown>> }).cards;
    expect(cards.map((c) => c.kind)).toEqual(['media', 'issue', 'issue', 'issue', 'countdown', 'cta']);
    expect(cards[0]).toMatchObject({ media: { src: `asset:${photo}` } });
    expect(cards[1]).toMatchObject({ title: 'Fund schools', icon: 'school' });
    expect(cards[2].icon).toBeUndefined();
    expect(cards[4]).toMatchObject({ date: '2026-11-03' });
    expect(cards[5]).toMatchObject({ heading: 'Stand with Jordan', cta: { label: 'Donate', target: 'donate' } });
    expect(r.section.style).toMatchObject({ background: 'deep' });
    expect(sent(model, 0)).toContain('cards: exactly 4');
    expect(sent(model, 0)).toContain('priority \\"Water\\"');
  });

  it('gives the showpiece heroes their photo, and the editorial cover its dateline from the facts (PW-241)', async () => {
    const photo = 'p'.repeat(24);
    for (const variant of ['poster', 'editorial'] as const) {
      const model = answering(HERO);
      const r = await writeSection(ctx, brief(planned({ variant, background: variant === 'poster' ? 'deep' : 'surface', media: [photo] })), { model });
      expect(r.ok, !r.ok ? r.error : '').toBe(true);
      if (!r.ok) throw new Error('unreachable');
      const content = r.section.content as Record<string, unknown>;
      expect(content.media).toMatchObject({ src: `asset:${photo}` });
      if (variant === 'editorial') expect(content.dateline).toBe('State Senate · District 14 · Election Day, November 3, 2026');
      else expect(content.dateline).toBeUndefined();
      expect(sent(model, 0)).toContain(variant === 'poster' ? 'like a poster' : 'magazine cover');
    }
  });

  it('writes a manifesto: one large line over the stated priorities as numbered principles (PW-241)', async () => {
    const words = {
      eyebrow: 'What we stand for',
      heading: 'Every child in District 14 deserves a funded school.',
      intro: null,
      cards: [
        { eyebrow: null, heading: 'Fund schools', body: 'Fully fund public schools.', icon: 'school' },
        { eyebrow: null, heading: 'Replace lead pipes', body: 'Clean water in every home.', icon: null },
        { eyebrow: null, heading: 'Clean energy jobs', body: 'Train workers for them.', icon: null },
      ],
    };
    const model = answering(words);
    const r = await writeSection(ctx, brief(planned({ type: 'layout', variant: 'manifesto', background: 'brand', role: 'priorities' })), { model });
    expect(r.ok, !r.ok ? r.error : '').toBe(true);
    if (!r.ok) throw new Error('unreachable');
    const content = r.section.content as { heading: string; cards: Array<Record<string, unknown>> };
    expect(content.heading).toBe(words.heading);
    expect(content.cards.map((c) => c.kind)).toEqual(['issue', 'issue', 'issue']);
    expect(sent(model, 0)).toContain('one sentence the campaign stands on');
    expect(sent(model, 0)).toContain('cards: exactly 3');
  });

  it('sends back a layout answer with the wrong number of cards', async () => {
    const short = { eyebrow: null, heading: 'Plan', intro: null, cards: [{ eyebrow: null, heading: 'One', body: 'x', icon: null }] };
    const r = await writeSection(ctx, brief(planned({ type: 'layout', variant: 'diagonal', background: 'surface', role: 'priorities' })), { model: answering(short) });
    expect(r.ok).toBe(false);
    expect(r.attempts).toBe(3);
  });

  it('throws a failed call, so the workflow step retries it', async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => { throw new Error('gateway timeout'); } });
    await expect(writeSection(ctx, brief(planned({})), { model })).rejects.toThrow('gateway timeout');
  });
});

/** A copywriter that answers each section's schema with plausible copy within limits. */
function fakeCopywriter() {
  return scriptedModel((prompt) => copyAnswer(prompt));
}

describe('a whole site, from each template', () => {
  it.each(listTemplates().map((t) => [t.key]))('%s generates a spec that passes parseSiteSpec with no template text left', async (key) => {
    const t = listTemplates().find((x) => x.key === key)!;
    const spec = instantiateTemplate(t, { name: 'Jordan for Senate' });
    const pages = (spec.pages as DraftPage[]).map((p) => ({ slug: p.slug, title: p.title, sections: p.sections }));
    const assets = [
      { id: 'p'.repeat(24), kind: 'portrait', alt: 'Jordan Rivera', width: 900, height: 1200 },
      { id: 'l'.repeat(24), kind: 'landscape', alt: 'Supporters', width: 1600, height: 900 },
    ];
    const plan = finalizePlan(
      { pages, facts: { electionDate: true, bio: true, issues: 3 }, assets, direction: { locked: null, chosen: null, current: t.direction } },
      draftProposal({ pages, facts: { electionDate: true, bio: true, issues: 3 }, assets, direction: { locked: null, chosen: null, current: t.direction } }),
    );
    // As the pipeline does (PW-221): the templates have no volunteer page or link, so no Volunteer button.
    const site = { ...SITE, volunteerHref: volunteerDestination({}, pages) };
    const model = fakeCopywriter();
    const written: Record<string, WriteResult> = {};
    for (const p of plan.pages) {
      for (const [i, s] of p.sections.entries()) {
        if (s.mode !== 'fill') continue;
        written[sectionKey(p.slug, i)] = await writeSection(
          ctx,
          { page: { slug: p.slug, title: p.title }, section: s, original: s.from !== null ? pages.find((d) => d.slug === p.slug)!.sections[s.from] : null, facts: FACTS, site, description: null, assets },
          { model },
        );
      }
    }
    for (const [k, w] of Object.entries(written)) expect(w.ok, `${k}: ${!w.ok && w.error}`).toBe(true);

    const siteDraft = { site: spec.site, theme: spec.theme, chrome: spec.chrome, integrations: {} };
    const a = assembleGenerated({ plan, pages, written, siteDraft, site });
    expect(a.ok).toBe(true);
    if (!a.ok) throw new Error('unreachable');
    const full = {
      version: 1,
      site: a.draft.site,
      theme: a.draft.theme,
      chrome: { ...spec.chrome, footer: { ...spec.chrome.footer, paidForBy: 'Paid for by Friends of Jordan Rivera' } },
      integrations: { donateUrl: 'https://secure.actblue.com/donate/jordan' },
      pages: a.draft.pages.map(({ origins: _o, ...p }) => p),
    };
    const parsed = parseSiteSpec(full);
    expect(parsed.ok ? [] : parsed.issues).toEqual([]);
    if (!parsed.ok) throw new Error('unreachable');
    expect(findPlaceholders(parsed.spec)).toEqual([]);
    // PW-207: the audit's rules find nothing critical in a generated site but the missing disclaimer settings.
    const origins = Object.fromEntries(a.draft.pages.map((p) => [p.slug, p.origins ?? []]));
    const critical = auditRules({ spec: parsed.spec, schemaIssues: [], origins }).filter((f) => f.severity === 'critical');
    expect(critical.filter((f) => f.rule !== 'disclaimer')).toEqual([]);
    expect(parsed.spec.site).toMatchObject({ candidateName: 'Jordan Rivera', office: 'State Senate', jurisdiction: 'District 14' });
    expect(a.draft.heroOptions).toHaveLength(2);
    expect(a.draft.pages[0].description).toContain('Jordan Rivera');
  });
});

describe('headlineEmphasis (PW-239)', () => {
  it('keeps only words that stand in the headline as written', () => {
    expect(headlineEmphasis('Clean water for every home', ' every home ')).toBe('every home');
    expect(headlineEmphasis('Clean water for every home', 'Every Home')).toBeUndefined();
    expect(headlineEmphasis('Clean water for every home', 'Clean water for every home')).toBeUndefined();
    expect(headlineEmphasis('Clean water for every home', null)).toBeUndefined();
    expect(headlineEmphasis('x'.repeat(80), 'x'.repeat(41))).toBeUndefined();
  });
});

describe('SEO-2: a description for every page', () => {
  const bio = planned({ type: 'bio', variant: 'longform', background: 'surface' });
  const BIO = { heading: 'Meet Jordan', lede: null, paragraphs: ['Jordan taught science in Millbrook for twelve years.', 'Jordan is running to fund the schools.'] };
  const DESC = 'Jordan Rivera taught science in Millbrook for twelve years. Read the story of the State Senate candidate for District 14.';

  it('asks the first written section of a page for the page description, naming what it must carry', async () => {
    const model = answering({ ...BIO, pageDescription: DESC });
    const r = await writeSection(ctx, brief(bio, { page: { slug: 'about', title: 'About' }, describesPage: true }), { model });
    expect(r).toMatchObject({ ok: true, pageDescription: DESC });
    expect(sent(model, 0)).toContain('pageDescription: 120 to 155 characters');
    expect(sent(model, 0)).toContain('About page, naming Jordan Rivera and the office (State Senate)');
  });

  it('asks the home page for the office, the place and the year', async () => {
    const model = answering(HERO);
    await writeSection(ctx, brief(planned({})), { model });
    expect(sent(model, 0)).toContain('naming the office (State Senate), the place (District 14), the year (2026)');
  });

  it('does not ask other sections', async () => {
    const model = answering(BIO);
    const r = await writeSection(ctx, brief(bio, { page: { slug: 'about', title: 'About' } }), { model });
    expect(r.ok && r.pageDescription).toBeFalsy();
    expect(sent(model, 0)).not.toContain('pageDescription');
  });

  it('retries a description that runs long or leaves out the name, and never cuts one', async () => {
    const long = `${DESC} ${DESC}`;
    const model = answering({ ...BIO, pageDescription: long }, { ...BIO, pageDescription: 'A teacher running for the State Senate in District 14, for schools and clean water.' }, { ...BIO, pageDescription: DESC });
    const r = await writeSection(ctx, brief(bio, { page: { slug: 'about', title: 'About' }, describesPage: true }), { model });
    expect(r).toMatchObject({ ok: true, pageDescription: DESC, attempts: 3 });
    expect(sent(model, 1)).toContain(`pageDescription: write 120 to 155 characters (got ${long.length})`);
    expect(sent(model, 2)).toContain('pageDescription: name Jordan Rivera');
  });

  it('keeps a section that fits when its description never does, without a description', async () => {
    const model = answering({ ...BIO, pageDescription: 'Too short.' });
    const r = await writeSection(ctx, brief(bio, { page: { slug: 'about', title: 'About' }, describesPage: true }), { model });
    expect(r.ok).toBe(true);
    expect(r.ok && r.pageDescription).toBeFalsy();
  });
});

describe('SEO-13: the home hero names the candidate in its h1', () => {
  it('sets the eyebrow of every option to "{Name} for {Office}" on the home page only', async () => {
    const r = await writeSection(ctx, brief(planned({})), { model: answering(HERO) });
    if (!r.ok) throw new Error(r.error);
    expect((r.section.content as { eyebrow?: string }).eyebrow).toBe('Jordan Rivera for State Senate');
    expect(r.heroOptions?.every((o) => o.eyebrow === 'Jordan Rivera for State Senate')).toBe(true);
    const inner = await writeSection(ctx, brief(planned({}), { page: { slug: 'about', title: 'About' } }), { model: answering(HERO) });
    if (!inner.ok) throw new Error(inner.error);
    expect((inner.section.content as { eyebrow?: string }).eyebrow).toBe('State Senate');
  });

  it("keeps the writer's eyebrow when the name and office do not fit", async () => {
    const r = await writeSection(ctx, brief(planned({}), { site: { ...SITE, office: 'Superintendent of Public Instruction' } }), { model: answering(HERO) });
    if (!r.ok) throw new Error(r.error);
    expect((r.section.content as { eyebrow?: string }).eyebrow).toBe('State Senate');
  });
});
