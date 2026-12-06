/**
 * PW-216: generation never invents testimonials, endorsements or any other
 * content that states a fact about the world (who said what, who backs the
 * campaign, a number, an event, an article). Those come only from staff:
 *
 * - no such section type can be planned, added as a filler or re-varied;
 * - a draft's staff sections reach the generated site exactly as staff left
 *   them, template text and all, and no model call sees them;
 * - layout cards of those kinds (quote, endorsement, stat, event, news) are
 *   never written either, even when the copy step is handed one directly.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES, COMPOSITION_RULES, plannableVariants, SECTION_VARIANTS, STAFF_CARD_KINDS, type Party } from '@campaignsites/site-spec';
// Test-only: the wizard templates are the drafts the pipeline starts from, and the gallery's sample sections.
import { instantiateTemplate, listTemplates } from '../../site-components/src/templates';
import { sampleSections } from '../../site-components/src/fixtures';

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
  draftProposal,
  finalizePlan,
  sectionKey,
  writeSection,
  type CampaignFacts,
  type DraftPage,
  type DraftSection,
  type PlanInput,
  type Proposal,
  type WriteResult,
} from '../src';
import { clearModelConfigCache } from '../src/models';
import { copyAnswer, scriptedModel } from './fixtures/scripted-models';

beforeEach(() => {
  vi.clearAllMocks();
  clearModelConfigCache();
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.lLMLog.create.mockImplementation(async () => ({ id: `log_${db.lLMLog.create.mock.calls.length}` }));
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

/** Section types whose content states facts about the world: entered by staff, never generated. */
const STAFF_TYPES = ['testimonials', 'endorsements', 'events', 'stats', 'news', 'votingInfo', 'donationGoal', 'video', 'merch', 'supporterWall'];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAMPLES = sampleSections('DEMOCRAT' as Party);

/** Every string of a section turned into template text, as a staff section added but not yet filled in. */
function unfilled<T>(v: T): T {
  if (typeof v === 'string') return `[${v.slice(0, 30)}]` as T;
  if (Array.isArray(v)) return v.map(unfilled) as T;
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, ['type', 'variant', 'kind', 'provider', 'videoId', 'src', 'start', 'end', 'date', 'href', 'verified'].includes(k) ? x : unfilled(x)]),
    ) as T;
  }
  return v;
}

/** Staff sections a draft can hold: the gallery samples, filled in or not, and layouts with staff cards. */
function staffSections(): DraftSection[] {
  const out: DraftSection[] = [];
  for (const [key, s] of Object.entries(SAMPLES)) {
    if (!STAFF_TYPES.includes(key.split('.')[0])) continue;
    out.push(s as DraftSection, unfilled(s) as DraftSection);
  }
  const quote = { kind: 'quote', quote: '[A supporter says why they back Jordan]', name: '[Supporter name]', media: { src: 'placeholder:portrait', alt: '' } };
  out.push(
    { type: 'layout', variant: 'grid', content: { heading: '[Voices]', cards: [quote, { kind: 'text', heading: '[Why it matters]' }] } },
    { type: 'layout', variant: 'stack', content: { heading: '[Backed by]', cards: [{ kind: 'endorsement', name: '[Endorser]' }, { kind: 'stat', value: '[12]', label: '[Doors]' }] } },
    { type: 'layout', variant: 'rail', content: { cards: [{ kind: 'event', title: '[Rally]', start: '2026-10-01T18:00', venue: '[Venue]' }, { kind: 'news', title: '[Story]', date: '2026-09-01', href: 'https://example.org/a' }] } },
  );
  return out;
}

const pick = <T,>(xs: readonly T[], rand: () => number) => xs[Math.floor(rand() * xs.length)];

function draftOf(key: string): DraftPage[] {
  const t = listTemplates().find((x) => x.key === key)!;
  const spec = instantiateTemplate(t, { name: 'Jordan for Senate' });
  return (spec.pages as DraftPage[]).map((p) => ({ slug: p.slug, title: p.title, sections: [...p.sections] }));
}

/** Whether a layout holds a staff card that still has template text. */
const awaitsStaff = (s: DraftSection) =>
  s.type === 'layout' && JSON.stringify((s.content as { cards?: unknown[] }).cards?.filter((c) => STAFF_CARD_KINDS.includes((c as { kind: never }).kind))).includes('"[');

describe('staff-only content: what can be planned', () => {
  it('no staff section type is plannable, nor a filler', () => {
    for (const type of STAFF_TYPES) expect(plannableVariants(type), type).toEqual([]);
    for (const filler of COMPOSITION_RULES.fillers.home) expect(STAFF_TYPES, filler).not.toContain(filler.split('.')[0]);
  });

  it('every section type with a staff-entered field is unplannable', () => {
    for (const [type, cap] of Object.entries(CAPABILITIES)) {
      if (Object.values(cap.origins ?? {}).includes('staff')) expect(plannableVariants(type), type).toEqual([]);
    }
    // The list above names real section types, so a rename cannot quietly empty it.
    for (const type of STAFF_TYPES) expect(Object.keys(SECTION_VARIANTS), type).toContain(type);
  });

  it('keeps staff sections exactly where staff put them, whatever the model proposes', () => {
    const rand = rng(216);
    const staff = staffSections();
    for (let run = 0; run < 400; run++) {
      const template = listTemplates()[run % listTemplates().length];
      const pages = draftOf(template.key);
      for (const page of pages) {
        const n = Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) page.sections.splice(1 + Math.floor(rand() * page.sections.length), 0, pick(staff, rand));
      }
      const input: PlanInput = {
        pages,
        facts: { electionDate: rand() < 0.5, bio: rand() < 0.5, issues: Math.floor(rand() * 6) },
        assets: [{ id: 'p'.repeat(24), kind: 'portrait', alt: '', width: 900, height: 1200 }],
        direction: { locked: null, chosen: null, current: template.direction },
      };
      // A model that asks for staff sections: new ones, and staff sections re-varied or swapped for something it can write.
      const proposal: Proposal = {
        direction: null,
        rationale: null,
        pages: pages.map((p) => ({
          slug: p.slug,
          sections: [
            ...p.sections.map((s, i) => ({ from: i, type: rand() < 0.3 ? 'issues' : s.type, variant: rand() < 0.3 ? pick(['quoteGrid', 'featured', 'cardGrid'], rand) : s.variant })),
            ...Array.from({ length: Math.floor(rand() * 3) }, () => {
              const type = pick(['testimonials', 'endorsements', 'stats', 'events'], rand);
              return { from: null, type, variant: SECTION_VARIANTS[type as 'stats'][0] };
            }),
          ].sort(() => rand() - 0.5),
        })),
      };
      const plan = finalizePlan(input, rand() < 0.2 ? draftProposal(input) : proposal);

      for (const planned of plan.pages) {
        const draft = pages.find((p) => p.slug === planned.slug)!;
        const keptFrom = new Set(planned.sections.filter((s) => s.mode === 'keep').map((s) => s.from));
        for (const s of planned.sections) {
          if (s.mode === 'fill') {
            expect(STAFF_TYPES, `run ${run}: ${planned.slug} fills ${s.type}`).not.toContain(s.type);
            if (s.from !== null) expect(awaitsStaff(draft.sections[s.from]), `run ${run}: fills a layout with staff cards`).toBe(false);
          } else {
            const original = draft.sections[s.from!];
            expect({ type: s.type, variant: s.variant }, `run ${run}`).toEqual({ type: original.type, variant: original.variant });
          }
        }
        // Every staff section of the draft is in the plan, kept.
        draft.sections.forEach((s, i) => {
          if (STAFF_TYPES.includes(s.type) || awaitsStaff(s)) expect(keptFrom.has(i), `run ${run}: ${planned.slug} lost ${s.type} at ${i}`).toBe(true);
        });
      }
    }
  });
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
const SITE = { name: 'Jordan for Senate', candidateName: 'Jordan Rivera', office: 'State Senate', district: 'District 14', electionDate: '2026-11-03', contactEmail: null };
const ctx = { buildJobId: 'job_b', organizationId: 'org_1' };
const ASSETS = [
  { id: 'p'.repeat(24), kind: 'portrait', alt: 'Jordan Rivera', width: 900, height: 1200 },
  { id: 'l'.repeat(24), kind: 'landscape', alt: 'Supporters', width: 1600, height: 900 },
];

describe('staff-only content: what gets written', () => {
  it('a whole build carries staff sections through untouched, and no model call sees them', async () => {
    const pages = draftOf('modern-campaign');
    const home = pages[0];
    const testimonialsDraft = unfilled(SAMPLES['testimonials.quoteGrid']) as DraftSection;
    const endorsements = SAMPLES['endorsements.quoteCarousel'] as DraftSection;
    const voices = staffSections().find((s) => s.type === 'layout')!;
    home.sections.splice(2, 0, testimonialsDraft);
    home.sections.splice(4, 0, endorsements);
    home.sections.splice(6, 0, voices);

    const input: PlanInput = { pages, facts: { electionDate: true, bio: true, issues: 3 }, assets: ASSETS, direction: { locked: null, chosen: null, current: 'modern-minimal' } };
    const plan = finalizePlan(input, draftProposal(input));
    const model = scriptedModel((prompt) => copyAnswer(prompt));
    const written: Record<string, WriteResult> = {};
    for (const p of plan.pages) {
      for (const [i, s] of p.sections.entries()) {
        if (s.mode !== 'fill') continue;
        const original = s.from !== null ? pages.find((d) => d.slug === p.slug)!.sections[s.from] : null;
        written[sectionKey(p.slug, i)] = await writeSection(ctx, { page: { slug: p.slug, title: p.title }, section: s, original, facts: FACTS, site: SITE, description: null, assets: ASSETS }, { model });
      }
    }
    const a = assembleGenerated({ plan, pages, written, siteDraft: {}, site: SITE });
    expect(a.ok).toBe(true);
    if (!a.ok) throw new Error('unreachable');

    const out = a.draft.pages[0].sections;
    for (const staff of [testimonialsDraft, endorsements, voices]) expect(out).toContainEqual(staff);
    // Kept sections have no origin: the audit treats them as staff content.
    const origins = a.draft.pages[0].origins!;
    for (const staff of [testimonialsDraft, endorsements, voices]) expect(origins[out.indexOf(staff)]).toBeNull();

    const prompts = model.doGenerateCalls.map((c) => JSON.stringify(c.prompt));
    expect(prompts.length).toBeGreaterThan(0);
    const staffText = [
      ...(testimonialsDraft.content as { items: Array<{ quote: string; name: string }> }).items.flatMap((q) => [q.quote, q.name]),
      ...(endorsements.content as { items: Array<{ name: string }> }).items.map((e) => e.name),
      '[A supporter says why they back Jordan]',
      '[Supporter name]',
    ];
    for (const text of staffText) for (const p of prompts) expect(p).not.toContain(JSON.stringify(text).slice(1, -1));
    // Only the staff section carries `verified`.
    const verified = out.filter((s) => JSON.stringify(s).includes('"verified"'));
    expect(verified).toEqual([testimonialsDraft]);
  });

  const layoutBrief = (original: DraftSection) => ({
    page: { slug: '', title: 'Home' },
    section: { mode: 'fill' as const, from: 3, type: 'layout', variant: 'grid', background: 'surface' as const, media: [] },
    original,
    facts: FACTS,
    site: SITE,
    description: null,
    assets: ASSETS,
  });

  it('the copy step refuses a layout whose staff cards hold template text, before any call', async () => {
    const quote = { kind: 'quote', quote: '[A supporter says why they back Jordan]', name: '[Supporter name]' };
    const original = { type: 'layout', variant: 'grid', content: { heading: '[Why we run]', cards: [{ kind: 'text', heading: '[The plan]', body: '[Body]' }, quote] } };
    const model = scriptedModel(() => ({ texts: ['Why we run', 'The plan', 'Fund schools.'] }));
    const r = await writeSection(ctx, layoutBrief(original), { model });
    expect(r).toMatchObject({ ok: false, attempts: 0 });
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it('writes the other cards of a layout around staff cards staff filled in, leaving those alone', async () => {
    const quote = { kind: 'quote', quote: 'Jordan fixed our bridge.', name: 'Ana Ruiz', media: { src: '/cs-media/s/ana.jpg', alt: 'Ana Ruiz' } };
    const stat = { kind: 'stat', value: '12,000', label: 'Doors knocked' };
    const original = { type: 'layout', variant: 'grid', content: { heading: '[Why we run]', cards: [{ kind: 'text', heading: '[The plan]', body: '[Body]' }, quote, stat] } };
    const model = scriptedModel(() => ({ texts: ['Why we run', 'The plan', 'Fund schools, fix pipes.'] }));
    const r = await writeSection(ctx, layoutBrief(original), { model });
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain('cards[0].heading: [The plan]');
    expect(prompt).not.toContain('cards[1]');
    expect(prompt).not.toContain('cards[2]');
    if (!r.ok) throw new Error(r.error);
    const cards = (r.section.content as { cards: unknown[] }).cards;
    expect(cards[0]).toMatchObject({ heading: 'The plan', body: 'Fund schools, fix pipes.' });
    expect(cards.slice(1)).toEqual([quote, stat]);
  });
});
