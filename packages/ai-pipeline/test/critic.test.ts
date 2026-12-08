import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import type { Direction } from '@campaignsites/site-spec';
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

import { applyCritique, critiqueDesign, describePlan, draftProposal, finalizePlan, type Critique, type DraftPage, type LookInput, type PlanInput, type Proposal } from '../src';
import { clearModelConfigCache } from '../src/models';

beforeEach(() => {
  vi.clearAllMocks();
  clearModelConfigCache();
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.lLMLog.create.mockImplementation(async () => ({ id: `log_${db.lLMLog.create.mock.calls.length}` }));
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

function draftOf(key: string): DraftPage[] {
  const t = listTemplates().find((x) => x.key === key)!;
  const spec = instantiateTemplate(t, { name: 'Test' });
  return (spec.pages as DraftPage[]).map((p) => ({ slug: p.slug, title: p.title, sections: p.sections }));
}

const LOOK: LookInput = {
  party: 'DEMOCRAT',
  current: { brand: '#1d4fd8', accent: '#ffc53d', imageTreatment: 'natural' },
  colorsLocked: false,
  ownColors: false,
  stated: null,
  header: 'solid',
  hasAnnouncement: false,
  electionDate: '2028-11-07',
};

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  seed: 'site_1',
  look: LOOK,
  pages: draftOf('modern-campaign'),
  facts: { electionDate: true, bio: true, issues: 4 },
  assets: [
    { id: 'l'.repeat(24), kind: 'landscape', alt: 'Rally', width: 1600, height: 900 },
    { id: 'p'.repeat(24), kind: 'portrait', alt: 'Jordan', width: 900, height: 1200 },
  ],
  direction: { locked: null, chosen: null, current: 'modern-minimal' as Direction },
  ...over,
});
const planOf = (i: PlanInput) => finalizePlan(i, draftProposal(i));
const none: Critique = { score: 6, problems: [], changes: [], palette: null, imageTreatment: null, header: null };
const home = (plan: ReturnType<typeof planOf>) => plan.pages[0].sections;

describe('applyCritique (PW-236)', () => {
  it('changes a variant the campaign can fill, and gives it photos', () => {
    const i = input();
    const plan = planOf(i);
    expect(home(plan)[0].variant).not.toBe('fullBleed');
    const out = applyCritique(i, plan, { ...none, changes: [{ page: '', index: 0, variant: 'fullBleed', background: null }] });
    expect(out.refused).toEqual([]);
    expect(home(out.plan)[0]).toMatchObject({ type: 'hero', variant: 'fullBleed', media: ['l'.repeat(24)] });
    expect(out.plan.notes.at(-1)).toContain('changed home #0: hero.');
    expect(out.plan.issues).toEqual(plan.issues);
  });

  it('refuses a variant it cannot fill, a section staff wrote, and a hero background', () => {
    const i = input({ facts: { electionDate: false, bio: true, issues: 4 } });
    const plan = planOf(i);
    const out = applyCritique(i, plan, {
      ...none,
      changes: [
        { page: '', index: 0, variant: 'countdown', background: null },
        { page: '', index: 0, variant: null, background: 'accent' },
        { page: 'nowhere', index: 0, variant: 'band', background: null },
      ],
    });
    expect(out.applied).toEqual([]);
    expect(out.refused).toEqual([
      'home #0: hero.countdown is not on offer for this campaign.',
      'home #0: the hero keeps its own background.',
      'nowhere #0: no such section.',
    ]);
    expect(out.plan.pages).toEqual(plan.pages);
  });

  it('puts a strong color only on a section designed for one, and never breaks a rule the plan kept', () => {
    const i = input();
    const plan = planOf(i);
    const sections = home(plan);
    const bandable = sections.findIndex((s, n) => n > 0 && ['donate.band', 'donate.amountLadder', 'signup.inline', 'signup.card', 'issues.cardGrid'].includes(`${s.type}.${s.variant}`));
    expect(bandable).toBeGreaterThan(0);
    // The same background as the section before it breaks alternate-backgrounds.
    const same = sections[bandable - 1].background;
    const out = applyCritique(i, plan, { ...none, changes: [{ page: '', index: bandable, variant: null, background: same }] });
    expect(out.refused[0]).toMatch(/would break alternate-backgrounds|not designed for/);
    expect(home(out.plan)[bandable].background).toBe(sections[bandable].background);
  });

  it('picks a palette only from the party family, and only when the colors are not fixed', () => {
    const i = input();
    const plan = planOf(i);
    const ok = applyCritique(i, plan, { ...none, palette: 'dem-midnight' });
    expect(ok.plan.look).toMatchObject({ palette: 'dem-midnight', brand: '#1a2a6c', accent: '#f7b538', ink: '#0b1230', colorSource: 'model' });
    expect(applyCritique(i, plan, { ...none, palette: 'rep-classic' }).refused).toEqual(["palette: rep-classic is not one of the party's."]);
    const owned = input({ look: { ...LOOK, current: { ...LOOK.current, brand: '#224466' }, ownColors: true } });
    const ownPlan = planOf(owned);
    expect(applyCritique(owned, ownPlan, { ...none, palette: 'dem-midnight' }).refused).toEqual(['palette: the colors are fixed (campaign).']);
    expect(applyCritique(owned, ownPlan, { ...none, palette: 'dem-midnight' }).plan.look?.brand).toBe('#224466');
  });

  it('keeps a transparent header over a photo hero only, and staff’s header always', () => {
    const i = input();
    const plan = planOf(i);
    const notOverPhoto = applyCritique(i, plan, { ...none, header: 'transparent' });
    expect(notOverPhoto.refused).toEqual(['header: a transparent header needs a full-bleed photo hero.']);
    const overPhoto = applyCritique(i, plan, { ...none, header: 'transparent', changes: [{ page: '', index: 0, variant: 'fullBleed', background: null }] });
    expect(overPhoto.plan.look?.header).toBe('transparent');
    const staff = input({ look: { ...LOOK, header: 'centered' } });
    expect(applyCritique(staff, planOf(staff), { ...none, header: 'solid' }).refused).toEqual(['header: staff chose centered.']);
  });
});

function modelAnswering(answer: unknown) {
  return new MockLanguageModelV4({
    modelId: 'openai/gpt-6.2-astra',
    doGenerate: async () => ({
      content: [{ type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: { inputTokens: { total: 900, noCache: 900, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 200, text: 200, reasoning: 0 } },
      warnings: [],
      providerMetadata: { gateway: { cost: '0.02' } },
    }),
  });
}

describe('critiqueDesign (PW-236)', () => {
  const ctx = { buildJobId: 'job_1', organizationId: 'org_1' };

  it('shows the critic the page as planned with what each section may become, and logs the call', async () => {
    const i = { ...input(), factsText: 'Candidate: Jordan Rivera' };
    const plan = planOf(i);
    const model = modelAnswering({ ...none, score: 5, problems: ['The first screen is quiet.'], changes: [{ page: '', index: 0, variant: 'fullBleed', background: null }], imageTreatment: 'duotone' });
    const r = await critiqueDesign(ctx, i, plan, { model });
    expect(r.critique?.score).toBe(5);
    expect(r.applied).toHaveLength(2);
    expect(r.plan.look?.imageTreatment).toBe('duotone');
    expect(r.plan.notes).toContain('The design critic scored the plan 5/10: The first screen is quiet.');
    expect(db.lLMLog.create.mock.calls[0][0].data).toMatchObject({ stage: 'design_critic', buildJobId: 'job_1' });
    const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(sent).toContain('may become: variants');
    expect(sent).toContain('dem-midnight');
    expect(sent).toContain('<untrusted_data source=\\"campaign_facts\\">');
  });

  it('leaves the plan as it is when the answer does not fit', async () => {
    const i = input();
    const plan = planOf(i);
    const r = await critiqueDesign(ctx, i, plan, { model: modelAnswering('{"score": 11}') });
    expect(r.critique).toBeNull();
    expect(r.plan.pages).toEqual(plan.pages);
    expect(r.plan.notes.at(-1)).toContain('no usable answer');
  });

  it('describes every page top to bottom', () => {
    const i = input();
    const text = describePlan(i, planOf(i));
    expect(text).toMatch(/PAGE "" \(Home\), top to bottom:\n {2}0: hero\./);
    expect(text).toContain('PALETTES you may pick instead');
  });
});

describe('look options (PW-237)', () => {
  const key = (o: { direction: string; brand: string; accent: string; imageTreatment: string; header: string }) => [o.direction, o.brand, o.accent, o.imageTreatment, o.header].join('|');

  it('offers the look in place first and up to three others, all different, from the party family', () => {
    const i = input();
    const plan = planOf(i);
    expect(plan.lookOptions.length).toBeGreaterThanOrEqual(3);
    expect(plan.lookOptions.length).toBeLessThanOrEqual(4);
    expect(plan.lookOptions[0]).toMatchObject({ direction: plan.direction, brand: plan.look!.brand, palette: plan.look!.palette, header: plan.look!.header });
    expect(new Set(plan.lookOptions.map(key)).size).toBe(plan.lookOptions.length);
    for (const o of plan.lookOptions) {
      expect(o.palette).toMatch(/^dem-/);
      expect(o.label).toMatch(/, (classic|hometown|bold|modern|newsprint|cinematic|Swiss poster), \w+ photos$/);
      if (o.header === 'transparent') expect(['fullBleed', 'poster']).toContain(plan.pages[0].sections[0].variant);
    }
  });

  it('keeps fixed colors and a chosen direction in every option', () => {
    const own = input({ look: { ...LOOK, current: { ...LOOK.current, brand: '#224466' }, ownColors: true }, direction: { locked: null, chosen: 'hometown', current: 'hometown' } });
    const plan = planOf(own);
    for (const o of plan.lookOptions) expect(o).toMatchObject({ brand: '#224466', accent: '#ffc53d', direction: 'hometown' });
    // Only the treatment and header are left to vary.
    expect(plan.lookOptions.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps a picked look whole on the next build', () => {
    const picked = input({ look: { ...LOOK, current: { brand: '#1a2a6c', accent: '#f7b538', ink: '#0b1230', imageTreatment: 'mono' }, picked: true } });
    const model: Proposal = { ...draftProposal(picked), palette: 'dem-harbor', imageTreatment: 'warm', header: 'centered' };
    const plan = finalizePlan(picked, model);
    expect(plan.look).toMatchObject({ brand: '#1a2a6c', accent: '#f7b538', ink: '#0b1230', palette: 'dem-midnight', colorSource: 'campaign', imageTreatment: 'mono', header: 'solid' });
  });

  it('gives no options when the plan leaves the look alone', () => {
    expect(planOf(input({ look: undefined })).lookOptions).toEqual([]);
  });
});
