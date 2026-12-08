/**
 * PW-215: the editor's per-section AI actions. Single-section steps: the model
 * sees only the words it may rewrite, every answer is checked against the
 * schema and the variant's limits and audited, and every call is logged.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { aiActionBlocked, aiTextSlots, pageSection, type PageSection } from '@campaignsites/site-spec';
// Test-only: the gallery's sample sections.
import { sampleLayouts, sampleSections } from '../../site-components/src/fixtures';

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

import { runSectionAction, type SectionActionInput } from '../src';
import { clearModelConfigCache } from '../src/models';

beforeEach(() => {
  vi.clearAllMocks();
  clearModelConfigCache();
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.lLMLog.create.mockImplementation(async () => ({ id: `log_${db.lLMLog.create.mock.calls.length}` }));
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

const usage = { inputTokens: { total: 400, noCache: 400, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 80, text: 80, reasoning: 0 } };
function answering(modelId: string, ...answers: unknown[]) {
  let n = 0;
  return new MockLanguageModelV4({
    modelId,
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify(answers[Math.min(n++, answers.length - 1)]) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage,
      warnings: [],
      providerMetadata: { gateway: { cost: '0.004' } },
    }),
  });
}
const writer = (...texts: string[][]) => answering('anthropic/claude-opus-5.5', ...texts.map((t) => ({ texts: t })));
const reviewer = (...findings: unknown[][]) => answering('openai/gpt-6.2-astra', ...(findings.length ? findings : [[]]).map((f) => ({ findings: f })));
const sent = (model: MockLanguageModelV4, i = 0) => JSON.stringify(model.doGenerateCalls[i].prompt);

const samples = sampleSections('DEMOCRAT');
const layouts = sampleLayouts();
const hero = pageSection.parse(samples['hero.statement']);
const FACTS = 'Candidate: Jordan Avery\nOffice: State Senate\nDistrict: District 14\nPriority 1: Bridges. Fix the 40 poor-rated bridges first.';
const input = (section: PageSection, over: Partial<SectionActionInput> = {}): SectionActionInput => ({
  section,
  action: 'tighten',
  page: { slug: '', title: 'Home' },
  factsText: FACTS,
  description: null,
  ...over,
});
const ctx = { buildJobId: 'job_edit', organizationId: 'org_1' };

const TIGHT = ['Jordan Avery for Senate', 'Fix what’s broken.', 'A county engineer bringing straight answers and repairs to District 14.', 'Chip in $25', 'Volunteer'];

describe('section AI actions', () => {
  it('tightens a section: words only, the rest of the section as it was, audited, every call logged and charged', async () => {
    const w = writer(TIGHT);
    const r = reviewer();
    const out = await runSectionAction(ctx, input(hero), { write: { model: w }, review: { model: r } });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.section.content).toMatchObject({ headline: 'Fix what’s broken.', primaryCta: { label: 'Chip in $25', target: (hero.content as { primaryCta: { target: string } }).primaryCta.target } });
    expect(out.changed).toEqual(['eyebrow', 'headline', 'subhead']);
    // Links, media and style untouched.
    const { content: _a, ...restBefore } = hero;
    const { content: _b, ...restAfter } = out.section;
    expect(restAfter).toEqual(restBefore);
    expect((out.section.content as Record<string, unknown>).media).toEqual((hero.content as Record<string, unknown>).media);
    // One writer call (task edit) and one review (task audit), each a log row charged to the editor job.
    expect(out.logIds).toHaveLength(2);
    expect(db.lLMLog.create.mock.calls.map((c) => c[0].data.stage)).toEqual(['edit', 'audit']);
    expect(db.lLMLog.create.mock.calls.every((c) => c[0].data.buildJobId === 'job_edit' && c[0].data.organizationId === 'org_1')).toBe(true);
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
    // The current copy reaches the writer as quoted data, and the reviewer sees the words before the edit as support.
    expect(sent(w)).toContain('Fix what’s broken. Build what’s next.');
    expect(sent(r)).toContain("The section's words before this edit");
    expect(sent(r)).toContain('A county engineer bringing straight answers');
  });

  it('sends an answer that does not fit back with what was wrong', async () => {
    const tooLong = [...TIGHT];
    tooLong[1] = 'Fix what’s broken. Build what’s next. And then some more words.';
    const w = writer(tooLong, TIGHT);
    const out = await runSectionAction(ctx, input(hero), { write: { model: w }, review: { model: reviewer() } });
    expect(out.ok && out.attempts).toBe(2);
    expect(sent(w, 1)).toContain('headline: tightened text is longer than the original');
  });

  it('refuses web addresses and contact details the section did not have', async () => {
    const withUrl = [...TIGHT];
    withUrl[2] = 'Read the plan at averyforsenate.com or call 555-201-3344.';
    const w = writer(withUrl, TIGHT);
    const out = await runSectionAction(ctx, input(hero, { action: 'urgent' }), { write: { model: w }, review: { model: reviewer() } });
    expect(out.ok).toBe(true);
    expect(sent(w, 1)).toContain('remove the web address');
    expect(sent(w, 1)).toContain('remove the phone number');
  });

  it('refuses a number or voting logistics that neither the section nor the campaign gave (PW-225, PW-226)', async () => {
    const invented = [...TIGHT];
    invented[2] = 'A county engineer who fixed 52 bridges. Register to vote by Friday.';
    const w = writer(invented, TIGHT);
    const out = await runSectionAction(ctx, input(hero, { action: 'urgent' }), { write: { model: w }, review: { model: reviewer() } });
    expect(out.ok && out.attempts).toBe(2);
    expect(sent(w, 1)).toContain('is a number the campaign did not give');
    expect(sent(w, 1)).toContain('52');
    expect(sent(w, 1)).toContain('Copy may not tell people how, when or where to register or vote');
    // A number from the facts is fine.
    const grounded = [...TIGHT];
    grounded[2] = 'A county engineer who will fix the 40 poor-rated bridges first.';
    const ok = await runSectionAction(ctx, input(hero, { action: 'urgent' }), { write: { model: writer(grounded) }, review: { model: reviewer() } });
    expect(ok.ok && ok.attempts).toBe(1);
  });

  it('wants one text per slot', async () => {
    const w = writer(TIGHT.slice(0, 3), TIGHT);
    const out = await runSectionAction(ctx, input(hero), { write: { model: w }, review: { model: reviewer() } });
    expect(out.ok && out.attempts).toBe(2);
    expect(sent(w, 1)).toContain('Answer with exactly 5 texts (got 3)');
  });

  it('sends critical audit findings back to the writer, and gives up after three tries', async () => {
    const claim = [...TIGHT];
    claim[2] = 'Endorsed by every mayor in District 14.';
    const finding = { section: 'section', severity: 'critical', category: 'unsupported_claim', quote: 'Endorsed by every mayor', problem: 'The facts give no endorsements.', fix: 'Remove it.' };
    const fixed = await runSectionAction(ctx, input(hero, { action: 'regenerate' }), { write: { model: writer(claim, TIGHT) }, review: { model: reviewer([finding], []) } });
    expect(fixed.ok && fixed.attempts).toBe(2);
    expect(fixed.ok && fixed.logIds).toHaveLength(4);

    const w = writer(claim);
    const failed = await runSectionAction(ctx, input(hero, { action: 'regenerate' }), { write: { model: w }, review: { model: reviewer([finding]) } });
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    expect(failed.attempts).toBe(3);
    expect(failed.logIds).toHaveLength(6);
    expect(failed.findings?.[0].rule).toBe('unsupported_claim');
    expect(sent(w, 1)).toContain('Endorsed by every mayor');
  });

  it('keeps warnings for staff and changes nothing when the copy is already right', async () => {
    const warn = { section: 'section', severity: 'warning', category: 'tone', quote: 'Fix what’s broken.', problem: 'A little blunt.', fix: '' };
    const out = await runSectionAction(ctx, input(hero), { write: { model: writer(TIGHT) }, review: { model: reviewer([warn]) } });
    expect(out.ok && out.warnings.map((f) => f.rule)).toEqual(['tone']);

    const same = aiTextSlots(hero).map((s) => s.text);
    const r = reviewer();
    const unchanged = await runSectionAction(ctx, input(hero, { action: 'urgent' }), { write: { model: writer(same) }, review: { model: r } });
    expect(unchanged.ok && unchanged.changed).toEqual([]);
    expect(r.doGenerateCalls).toHaveLength(0);
  });

  it('translates image descriptions too', async () => {
    // A real photo (sample sections carry placeholder art, whose description is template text).
    const base = samples['hero.splitPortrait'] as PageSection;
    const section = pageSection.parse({ ...base, content: { ...(base.content as object), media: { src: 'asset:photo0000000000000001', alt: 'Jordan Avery at the Route 9 bridge' } } });
    const slots = aiTextSlots(section, { alt: true });
    expect(slots.some((s) => s.alt)).toBe(true);
    const w = writer(slots.map((s) => `ES ${s.text}`.slice(0, s.max)));
    const out = await runSectionAction(ctx, input(section, { action: 'translate', locale: 'es-US' }), { write: { model: w }, review: { model: reviewer() } });
    expect(out.ok).toBe(true);
    expect(sent(w)).toContain('Translate this copy into Spanish');
    if (out.ok) expect(out.changed).toEqual(slots.map((s) => s.path));
  });
});

describe('staff-only content never reaches the model', () => {
  it('refuses sections staff write, without a call', async () => {
    const w = writer(['x']);
    const out = await runSectionAction(ctx, input(pageSection.parse(samples['votingInfo.checklist'])), { write: { model: w } });
    expect(out).toMatchObject({ ok: false, attempts: 0 });
    expect(w.doGenerateCalls).toHaveLength(0);
    expect(db.lLMLog.create).not.toHaveBeenCalled();
  });

  it.each(['testimonials.quoteGrid', 'endorsements.quoteCarousel', 'events.list', 'news.cardList', 'stats.cards'])(
    '%s: only its headings and intros are slots; quotes, names, figures and dates are never sent',
    async (key) => {
      const section = pageSection.parse(samples[key]);
      const slots = aiTextSlots(section, { alt: true, placeholders: true });
      const w = writer(slots.map((s) => s.text.slice(0, Math.max(1, s.text.length - 1))));
      const out = await runSectionAction(ctx, input(section), { write: { model: w }, review: { model: reviewer() } });
      expect(out.ok).toBe(true);
      const items = ((section.content as { items?: unknown[] }).items ?? []) as Array<Record<string, unknown>>;
      for (const item of items) {
        for (const k of ['quote', 'name', 'value', 'date', 'start', 'outlet']) {
          if (typeof item[k] === 'string') expect(sent(w)).not.toContain(JSON.stringify(item[k]).slice(1, -1));
        }
      }
      if (out.ok) expect((out.section.content as { items?: unknown }).items).toEqual((section.content as { items?: unknown }).items);
    },
  );

  it('leaves staff cards in a layout alone', async () => {
    const section = pageSection.parse(layouts.sidebar);
    const slots = aiTextSlots(section);
    expect(slots.map((s) => s.path)).toEqual(['heading', 'cards[0].label']);
    const w = writer(['Why we win', 'to Election Day']);
    const out = await runSectionAction(ctx, input(section), { write: { model: w }, review: { model: reviewer() } });
    expect(out.ok).toBe(true);
    expect(sent(w)).not.toContain('Individual donors');
    expect(sent(w)).not.toContain('4,812');
    const cards = (section.content as { cards: unknown[] }).cards;
    if (out.ok) expect((out.section.content as { cards: unknown[] }).cards.slice(1)).toEqual(cards.slice(1));
  });

  it('blocks every action on a section with nothing it may write, and says why', () => {
    expect(aiActionBlocked(pageSection.parse(samples['votingInfo.keyDates']), 'regenerate')).toMatch(/Only campaign staff/);
    expect(aiActionBlocked(hero, 'tighten')).toBeNull();
  });
});
