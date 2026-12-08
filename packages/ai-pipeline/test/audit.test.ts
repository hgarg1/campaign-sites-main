import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { parseSiteSpec, type SiteSpec } from '@campaignsites/site-spec';
// Test-only: a real template gives the theme and chrome a valid site needs.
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

import { AUDIT_RULES, auditRules, describeFinding, factsText, REVIEW_INSTRUCTIONS, reviewProse, sectionProse, summarizeAudit, type AuditFinding, type CampaignFacts, type ReviewSection } from '../src';
import { INGEST_INSTRUCTIONS } from '../src/ingest/ingest';
import { clearModelConfigCache } from '../src/models';

beforeEach(() => {
  vi.clearAllMocks();
  clearModelConfigCache();
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.lLMLog.create.mockImplementation(async () => ({ id: `log_${db.lLMLog.create.mock.calls.length}` }));
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

const COMPLIANCE = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Friends of Jordan Rivera' };
const HERO = {
  type: 'hero',
  variant: 'statement',
  content: {
    eyebrow: 'State Senate',
    headline: 'Jordan Rivera for State Senate',
    subhead: 'A science teacher who will fully fund public schools.',
    primaryCta: { label: 'Donate', target: 'donate' },
    secondaryCta: { label: 'Our plan', target: 'page', href: '/issues' },
  },
};
const BIO = { type: 'bio', variant: 'longform', content: { heading: 'Meet Jordan', paragraphs: ['Jordan Rivera taught science in Millbrook for twelve years.', 'Jordan lives in Millbrook with two kids.'] } };

/** A valid site: the template's theme and chrome, two pages of our own, and the given changes. */
function site(change: (s: Record<string, any>) => void = () => {}): SiteSpec {
  const t = instantiateTemplate(listTemplates()[0], { name: 'Jordan for Senate' }) as Record<string, any>;
  const input: Record<string, any> = {
    version: 1,
    site: { name: 'Jordan for Senate', candidateName: 'Jordan Rivera', office: 'State Senate', contactEmail: 'hello@jordanforsenate.com' },
    theme: t.theme,
    chrome: {
      ...t.chrome,
      header: { ...t.chrome.header, nav: [{ label: 'Issues', href: '/issues' }], cta: { label: 'Donate', target: 'donate' } },
      announcement: undefined,
      footer: { ...t.chrome.footer, paidForBy: 'Paid for by Friends of Jordan Rivera', links: [{ label: 'Privacy', href: '/privacy' }] },
    },
    integrations: { donateUrl: 'https://secure.actblue.com/donate/jordan' },
    compliance: COMPLIANCE,
    pages: [
      { slug: '', title: 'Home', sections: [structuredClone(HERO), structuredClone(BIO)] },
      { slug: 'issues', title: 'Issues', sections: [structuredClone(BIO)] },
    ],
  };
  change(input);
  const parsed = parseSiteSpec(input);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.spec;
}
const GENERATED = { '': ['home#0', 'home#1'], issues: [null] };
const critical = (f: AuditFinding[]) => f.filter((x) => x.severity === 'critical');
const rules = (spec: SiteSpec, origins: Record<string, Array<string | null>> = GENERATED) => auditRules({ spec, schemaIssues: [], origins });

describe('audit rules (PW-207)', () => {
  it('pass a well-formed site', () => {
    expect(critical(rules(site()))).toEqual([]);
  });

  it('has a test for every rule', () => {
    // Each rule below is exercised by name; adding a rule means adding a case.
    const tested = ['schema', 'required-pages', 'disclaimer', 'links', 'donate-hosts', 'urls-in-copy', 'pii', 'secrets', 'alt-text', 'staff-only', 'numbers', 'voting-logistics'];
    expect([...AUDIT_RULES].sort()).toEqual([...tested].sort());
  });

  it('schema: a site that does not validate fails, and the finding names the generated section', () => {
    const f = auditRules({
      spec: null,
      schemaIssues: [{ severity: 'error', path: 'pages.0.sections.1.content.heading', message: 'Required' }],
      origins: GENERATED,
    });
    expect(f).toEqual([expect.objectContaining({ rule: 'schema', severity: 'critical', section: 'home#1' })]);
  });

  it('required-pages: the home page opens with a hero', () => {
    const spec = site();
    const broken = { ...spec, pages: [{ ...spec.pages[0], sections: [spec.pages[0].sections[1]] }, spec.pages[1]] } as SiteSpec;
    expect(critical(rules(broken)).map((f) => f.rule)).toContain('required-pages');
  });

  it('disclaimer: a site without its disclaimer facts always fails, and only a person can fix it', () => {
    const f = critical(rules(site((s) => delete s.compliance)));
    expect(f).toEqual([expect.objectContaining({ rule: 'disclaimer', section: null })]);
    expect(summarizeAudit(f)).toMatchObject({ ok: false, blocking: [expect.objectContaining({ rule: 'disclaimer' })] });
  });

  it('links: a button to a page that does not exist; a donate button with no donate link; a volunteer button with no page', () => {
    const f = rules(
      site((s) => {
        s.pages[0].sections[0].content.secondaryCta = { label: 'Events', target: 'page', href: '/events' };
        s.pages[1].sections.push({ type: 'donate', variant: 'band', content: { heading: 'Chip in', ctaLabel: 'Donate' } });
        delete s.integrations.donateUrl;
        s.chrome.header.nav.push({ label: 'Volunteer', href: '/volunteer' });
      }),
    );
    const links = f.filter((x) => x.rule === 'links');
    expect(links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ severity: 'critical', section: 'home#0', message: expect.stringContaining('/events') }),
        expect.objectContaining({ severity: 'critical', path: 'chrome.header.cta', section: null, message: expect.stringContaining('Integrations') }),
        expect.objectContaining({ severity: 'critical', path: 'chrome.header.nav[1].href', section: null }),
      ]),
    );
    // The privacy and accessibility pages are always there.
    expect(rules(site((s) => s.chrome.header.nav.push({ label: 'Access', href: '/accessibility' }))).filter((x) => x.rule === 'links')).toEqual([]);
  });

  it('links (PW-221): a volunteer button with nowhere to go blocks, and only a person can fix it', () => {
    const volunteerButton = (s: Record<string, any>) => {
      s.pages[0].sections[0].content.secondaryCta = { label: 'Volunteer', target: 'volunteer' };
    };
    const f = rules(site(volunteerButton)).filter((x) => x.rule === 'links');
    expect(f).toEqual([
      expect.objectContaining({
        severity: 'critical',
        section: null,
        path: 'pages[0].sections[0].content.secondaryCta.href',
        message: expect.stringContaining('add a Volunteer page'),
      }),
    ]);
    expect(summarizeAudit(f).blocking).toHaveLength(1);
    // Somewhere to go: a volunteer link in Integrations, or a Volunteer page.
    const withLink = site((s) => {
      volunteerButton(s);
      s.integrations.volunteerHref = 'https://www.mobilize.us/jordan';
    });
    const withPage = site((s) => {
      volunteerButton(s);
      s.pages.push({ slug: 'volunteer', title: 'Volunteer', sections: [structuredClone(BIO)] });
    });
    expect(rules(withLink).filter((x) => x.rule === 'links')).toEqual([]);
    expect(rules(withPage, { ...GENERATED, volunteer: [null] }).filter((x) => x.rule === 'links')).toEqual([]);
  });

  it('links (PW-416): a test site needs no fundraising page, because its renderer serves /donate', () => {
    const noDonateLink = site((s) => {
      s.pages[1].sections.push({ type: 'donate', variant: 'band', content: { heading: 'Chip in', ctaLabel: 'Donate' } });
      delete s.integrations.donateUrl;
    });
    const donateFindings = (testSite: boolean) =>
      auditRules({ spec: noDonateLink, schemaIssues: [], origins: GENERATED, testSite }).filter((x) => x.rule === 'links' && x.severity === 'critical');
    expect(donateFindings(false).length).toBeGreaterThan(0);
    expect(donateFindings(true)).toEqual([]);
    // Only /donate: any other missing page still fails on a test site.
    const missing = site((s) => s.chrome.header.nav.push({ label: 'Events', href: '/events' }));
    expect(auditRules({ spec: missing, schemaIssues: [], origins: GENERATED, testSite: true }).filter((x) => x.rule === 'links')).toEqual([
      expect.objectContaining({ severity: 'critical', message: expect.stringContaining('/events') }),
    ]);
  });

  it('donate-hosts: an off-list payment link always fails, wherever it is', () => {
    const f = critical(
      rules(
        site((s) => {
          s.pages[1].sections[0].content.paragraphs.push('Give at https://www.paypal.com/donate/jordan today.');
          s.pages[0].sections[0].content.secondaryCta = { label: 'Give', target: 'external', href: 'https://gofundme.com/f/jordan' };
        }),
      ),
    );
    expect(f.filter((x) => x.rule === 'donate-hosts')).toEqual([
      expect.objectContaining({ section: 'home#0', quote: 'https://gofundme.com/f/jordan' }),
      expect.objectContaining({ section: null, quote: 'https://www.paypal.com/donate/jordan' }),
    ]);
    // An off-list donateUrl in the settings never validates at all.
    const input = { ...site(), integrations: { donateUrl: 'https://www.paypal.com/donate/jordan' } };
    expect(parseSiteSpec(input).ok).toBe(false);
  });

  it('urls-in-copy and pii: generated words may not carry links or contact details the campaign did not give', () => {
    const f = critical(
      rules(
        site((s) => {
          s.pages[0].sections[1].content.paragraphs = [
            'Write to jordan.rivera@gmail.com or call (555) 867-5309. Visit www.jordanrivera.com.',
            'Or write to hello@jordanforsenate.com.',
            'My SSN is 078-05-1120 and my card is 4111 1111 1111 1111.',
          ];
        }),
      ),
    );
    expect(f.map((x) => [x.rule, x.quote])).toEqual([
      ['urls-in-copy', 'www.jordanrivera.com.'],
      ['pii', 'jordan.rivera@gmail.com'],
      ['pii', '(555) 867-5309'],
      ['pii', '078-05-1120'],
      ['pii', '4111 1111 1111 1111'],
    ]);
    expect(f.every((x) => x.section === 'home#1')).toBe(true);
    // Staff-written sections are theirs: contact details there are not flagged.
    expect(critical(rules(site((s) => s.pages[1].sections[0].content.paragraphs.push('Call (555) 867-5309.'))))).toEqual([]);
  });

  it('secrets: a credential fails anywhere, generated or not', () => {
    const f = critical(rules(site((s) => s.pages[1].sections[0].content.paragraphs.push('key sk_live_51Habcdefghijklmnop'))));
    expect(f).toEqual([expect.objectContaining({ rule: 'secrets', section: null })]);
    expect(JSON.stringify(f)).not.toContain('sk_live_51Habcdefghijklmnop');
  });

  it('alt-text: a photo without a description fails, for a person to fix', () => {
    const f = critical(
      rules(
        site((s) => {
          s.pages[0].sections[0] = { ...s.pages[0].sections[0], variant: 'splitPortrait' };
          s.pages[0].sections[0].content.media = { src: 'asset:abc', alt: '', kind: 'portrait', width: 900, height: 1200 };
        }),
      ),
    );
    expect(f).toEqual([expect.objectContaining({ rule: 'alt-text', section: null, path: 'pages[0].sections[0].content.media.alt' })]);
  });

  it('staff-only: generated sections may not write staff-only fields; site fields are flagged for staff to confirm', () => {
    const before = site();
    const after = site((s) => {
      s.site.electionDate = '2026-11-03';
      s.pages[0].sections[1] = { type: 'endorsements', variant: 'logoWall', content: { heading: 'Endorsed by', items: ['Teachers Union', 'Nurses Union', 'Firefighters', 'Sierra Club'].map((name) => ({ kind: 'organization', name })) } };
    });
    const f = auditRules({ spec: after, schemaIssues: [], before, origins: GENERATED }).filter((x) => x.rule === 'staff-only');
    expect(f).toEqual([
      expect.objectContaining({ severity: 'warning', path: 'site.electionDate' }),
      expect.objectContaining({ severity: 'critical', path: 'pages[0].sections[1].content.items' }),
    ]);
  });

  const CAMPAIGN = ['Candidate: Jordan Rivera\nBackground: Taught science in Millbrook for 12 years.', 'Jordan wants to fully fund public schools.'];
  const grounded = (spec: SiteSpec, sources: Array<string | null> | 'none' = CAMPAIGN) =>
    auditRules({ spec, schemaIssues: [], origins: GENERATED, sources: sources === 'none' ? undefined : sources }).filter((x) => x.rule === 'numbers' || x.rule === 'voting-logistics');

  it('numbers (PW-225): generated copy may use only the numbers the campaign gave, and the writer can fix it', () => {
    // "twelve" is the facts' 12; "two" is ordinary language.
    expect(grounded(site())).toEqual([]);
    const invented = site((s) => {
      s.pages[0].sections[1].content.paragraphs.push('Jordan raised test scores 31% in 2019, and $1,250,000 came back to Millbrook.');
    });
    const f = grounded(invented);
    expect(f.map((x) => x.quote)).toEqual(['31', '2019', '1,250,000']);
    expect(f[0]).toEqual(expect.objectContaining({ severity: 'critical', section: 'home#1', path: 'pages[0].sections[1].content.paragraphs[2]' }));
    expect(f[0].message).toContain('"31" is a number the campaign did not give');
    expect(summarizeAudit(f)).toMatchObject({ ok: false, blocking: [] });
    // A number staff wrote on the site counts as the campaign's own.
    const staffSaid = site((s) => {
      s.pages[1].sections[0].content.paragraphs.push('Test scores rose 31% in 2019.');
      s.pages[0].sections[1].content.paragraphs.push('Test scores rose 31% in 2019.');
    });
    expect(grounded(staffSaid)).toEqual([]);
    // Links, emails and phone numbers are other rules' business.
    expect(grounded(site((s) => s.pages[0].sections[1].content.paragraphs.push('Read more at https://example.org/plan-2030.')))).toEqual([]);
    // Without the campaign's words (as in the publish audit) the rule does not run.
    expect(grounded(invented, 'none')).toEqual([]);
  });

  it('voting-logistics (PW-226): generated copy may not tell people how, when or where to vote unless the campaign said exactly that', () => {
    const plan = site((s) => {
      s.pages[0].sections[1].content.paragraphs.push('Make a plan to vote. Early voting starts at City Hall the week before.');
    });
    const f = grounded(plan);
    expect(f).toEqual([
      expect.objectContaining({ rule: 'voting-logistics', severity: 'critical', section: 'home#1', quote: 'Early voting starts at City Hall the week before.' }),
    ]);
    expect(f[0].message).toContain("unless the campaign's own words say exactly that");
    expect(grounded(plan, [...CAMPAIGN, 'Early voting starts at City Hall the week before.'])).toEqual([]);
  });
});

const usage = { inputTokens: { total: 900, noCache: 900, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 80, text: 80, reasoning: 0 } };
const reviewer = (findings: unknown[]) =>
  new MockLanguageModelV4({
    modelId: 'openai/gpt-6.2-astra',
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify({ findings }) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage,
      warnings: [],
      providerMetadata: { gateway: { cost: '0.02' } },
    }),
  });
const SECTIONS: ReviewSection[] = [
  { key: 'home#0', page: '', type: 'hero', text: sectionProse(HERO) },
  { key: 'home#1', page: '', type: 'bio', text: sectionProse({ content: { heading: 'Meet Jordan', paragraphs: ['Jordan won the 2019 Teacher of the Year award.'] } }) },
];
const ctx = { buildJobId: 'job_a1', organizationId: 'org_1' };

describe("the reviewer judges against the campaign's own words (PW-224)", () => {
  const facts: CampaignFacts = {
    candidateName: { value: 'Pat Moreno', source: 'form' },
    office: { value: 'Sheriff', source: 'brief', quote: 'Sheriff of Calloway County' },
    district: null,
    electionDate: null,
    committeeName: null,
    bio: null,
    issues: [
      { title: 'Kit backlog', summary: 'In 2023, Sheriff Pat Moreno cleared the backlog of untested kits, all 61.', source: 'brief', quote: 'Cleared the backlog of untested rape kits (all 61)' },
    ],
  };

  it('gives the reviewer each fact with the words it came from; the writer still gets values only', () => {
    expect(factsText(facts, { sources: true }).split('\n')).toEqual([
      'Candidate: Pat Moreno',
      `Office: Sheriff (the campaign's words: "Sheriff of Calloway County")`,
      `Priority 1: Kit backlog. In 2023, Sheriff Pat Moreno cleared the backlog of untested kits, all 61. (the campaign's words: "Cleared the backlog of untested rape kits (all 61)")`,
    ]);
    expect(factsText(facts)).not.toContain("the campaign's words");
  });

  it('tells the reviewer to judge meaning, and ingest to keep whose record an item is', () => {
    expect(REVIEW_INSTRUCTIONS).toContain('Judge meaning, not wording.');
    expect(REVIEW_INSTRUCTIONS).toContain('a number, a name, a date, a place, an outcome, an endorsement, a quote, or a title or office');
    expect(INGEST_INSTRUCTIONS).toContain('the summary says so and names the candidate');
  });
});

describe('prose review (PW-207)', () => {
  it('reads only the words, against the facts, on the audit model', async () => {
    expect(sectionProse(HERO)).toEqual({
      'content.eyebrow': 'State Senate',
      'content.headline': 'Jordan Rivera for State Senate',
      'content.subhead': 'A science teacher who will fully fund public schools.',
      'content.primaryCta.label': 'Donate',
      'content.secondaryCta.label': 'Our plan',
    });
    const model = reviewer([]);
    const r = await reviewProse(ctx, { sections: SECTIONS, factsText: 'Candidate: Jordan Rivera. Taught science twelve years.', description: null }, { model });
    expect(r.findings).toEqual([]);
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain('Teacher of the Year');
    expect(prompt).toContain('Taught science twelve years');
    expect(db.lLMLog.create.mock.calls[0][0].data).toMatchObject({ buildJobId: 'job_a1' });
  });

  it('keeps grounded findings, downgrades ones whose words are not in the copy, and drops unknown sections', async () => {
    const model = reviewer([
      { section: 'home#1', severity: 'critical', category: 'unsupported_claim', quote: 'won the 2019 Teacher of the Year award', problem: 'The facts give no award.', fix: 'Say only that Jordan taught science.' },
      { section: 'home#0', severity: 'critical', category: 'voting_logistics', quote: 'Polls open at 7am', problem: 'Invented logistics.', fix: 'Remove it.' },
      { section: 'about#3', severity: 'critical', category: 'tone', quote: 'x', problem: 'y', fix: 'z' },
    ]);
    const r = await reviewProse(ctx, { sections: SECTIONS, factsText: 'facts', description: null }, { model });
    expect(r.dropped).toBe(2);
    expect(r.findings).toEqual([
      expect.objectContaining({ source: 'review', rule: 'unsupported_claim', severity: 'critical', section: 'home#1', path: 'content.paragraphs[0]' }),
      expect.objectContaining({ rule: 'voting_logistics', severity: 'warning', section: 'home#0' }),
    ]);
    const s = summarizeAudit(r.findings);
    expect(s.ok).toBe(false);
    expect(s.rewrite).toEqual({ 'home#1': ['"won the 2019 Teacher of the Year award": The facts give no award. Say only that Jordan taught science.'] });
    expect(s.blocking).toEqual([]);
  });

  it('cannot clear a rule finding: a missing disclaimer fails whatever the review says', async () => {
    const r = await reviewProse(ctx, { sections: SECTIONS, factsText: 'facts', description: null }, { model: reviewer([]) });
    const all = [...rules(site((s) => delete s.compliance)), ...r.findings];
    const s = summarizeAudit(all);
    expect(s.ok).toBe(false);
    expect(s.blocking.map(describeFinding)).toEqual([expect.stringContaining('')]);
    expect(s.blocking[0].rule).toBe('disclaimer');
  });

  it('makes no call when nothing was generated', async () => {
    const model = reviewer([]);
    expect(await reviewProse(ctx, { sections: [], factsText: '', description: null }, { model })).toMatchObject({ findings: [], model: null });
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});
