import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import {
  checkComposition,
  COMPOSITION_RULES,
  DIRECTIONS,
  isBandable,
  isImageHeavy,
  SECTION_VARIANTS,
  variantEligibility,
  mediaInventory,
  VARIANT_LIMITS,
  type Direction,
} from '@campaignsites/site-spec';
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

import { artDirect, artDirectionInputHash, recentLookOf, draftProposal, finalizePlan, planComposition, type LookInput, type DraftPage, type PlanAsset, type PlanInput, type Proposal } from '../src';
import { clearModelConfigCache } from '../src/models';

beforeEach(() => {
  vi.clearAllMocks();
  clearModelConfigCache();
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.lLMLog.create.mockImplementation(async () => ({ id: `log_${db.lLMLog.create.mock.calls.length}` }));
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

/** A small seeded PRNG, so a failing case can be replayed. */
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

function draftOf(key: string): DraftPage[] {
  const t = listTemplates().find((x) => x.key === key)!;
  const spec = instantiateTemplate(t, { name: 'Test' });
  return (spec.pages as DraftPage[]).map((p) => ({ slug: p.slug, title: p.title, sections: p.sections }));
}

const KINDS = ['portrait', 'cutout', 'landscape', 'square', 'logo'];
function assets(rand: () => number): PlanAsset[] {
  const out: PlanAsset[] = [];
  for (const kind of KINDS) {
    const n = Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) out.push({ id: `${kind}${i}`.padEnd(24, 'x'), kind, alt: '', width: 1600, height: 1200 });
  }
  return out;
}

const ALL_KEYS = Object.entries(SECTION_VARIANTS).flatMap(([t, vs]) => (vs as readonly string[]).map((v) => [t, v] as const));

/** Fisher–Yates: the same order on every engine (a random sort comparator is not). */
function shuffle<T>(xs: T[], rand: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Anything a model might answer: shuffled, dropped, re-varied, invented sections, other pages' indexes. */
function randomProposal(draft: DraftPage[], rand: () => number): Proposal {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  return {
    direction: rand() < 0.5 ? pick([...DIRECTIONS] as Direction[]) : null,
    rationale: 'x',
    pages: draft
      .filter(() => rand() < 0.9)
      .map((p) => {
        const sections: Proposal['pages'][number]['sections'] = p.sections
          .map((s, i) => ({ from: i as number | null, type: s.type, variant: rand() < 0.4 ? pick(ALL_KEYS)[1] : s.variant, cta: rand() < 0.5 ? ('volunteer' as const) : null }))
          .filter(() => rand() < 0.8);
        const extra = Math.floor(rand() * 5);
        for (let i = 0; i < extra; i++) {
          const [type, variant] = pick(ALL_KEYS);
          sections.splice(Math.floor(rand() * (sections.length + 1)), 0, { from: rand() < 0.1 ? 99 : null, type, variant, cta: null });
        }
        return { slug: p.slug, sections: shuffle(sections, rand) };
      }),
  };
}

describe('finalizePlan: generated plans always pass the composition rules', () => {
  it('holds for random photos, facts and model answers over every template', () => {
    // PLAN_SEED and PLAN_RUNS replay a failure or widen the search, e.g. PLAN_SEED=3 PLAN_RUNS=20000.
    const rand = rng(Number(process.env.PLAN_SEED ?? 214));
    for (let run = 0; run < Number(process.env.PLAN_RUNS ?? 2000); run++) {
      const template = listTemplates()[run % listTemplates().length];
      const draft = draftOf(template.key);
      const input: PlanInput = {
        pages: draft,
        facts: { electionDate: rand() < 0.5, bio: rand() < 0.6, issues: Math.floor(rand() * 9) },
        assets: assets(rand),
        direction: { locked: null, chosen: null, current: template.direction },
      };
      const proposal = rand() < 0.15 ? draftProposal(input) : randomProposal(draft, rand);
      const plan = finalizePlan(input, proposal);
      const ctx = `run ${run} (${template.key})`;

      // PW-231: a campaign with too little for any showpiece gets the signature warning, and only it.
      const canSign = COMPOSITION_RULES.signatures.home.some((key) => {
        const [type, variant] = key.split('.');
        return variantEligibility(type, variant, mediaInventory(input.assets), input.facts).ok;
      });
      // PW-232: likewise a home page with no section that may take a color band.
      const canBand = plan.pages[0].sections.slice(1).some((s) => s.mode === 'fill' && isBandable(s.type, s.variant));
      const unexpected = (issues: Array<{ rule: string }>) => issues.filter((i) => (canSign || i.rule !== 'signature') && (canBand || i.rule !== 'color-bands'));
      expect(unexpected(plan.issues), ctx).toEqual([]);
      expect(unexpected(checkComposition(planComposition(plan.pages))), ctx).toEqual([]);
      expect(plan.pages[0]?.slug, ctx).toBe('');
      expect(plan.pages[0].sections[0].type, ctx).toBe('hero');

      const inv = mediaInventory(input.assets);
      for (const page of plan.pages) {
        expect(page.sections.filter((s) => s.type === 'hero').length, ctx).toBeLessThanOrEqual(1);
        page.sections.forEach((s, i) => {
          const prev = page.sections[i - 1];
          if (prev && s.type !== 'layout') expect(prev.type, `${ctx}: ${page.slug} ${i}`).not.toBe(s.type);
          if (prev) expect(isImageHeavy(prev.type, prev.variant) && isImageHeavy(s.type, s.variant), ctx).toBe(false);
          if (s.mode !== 'fill' || s.type === 'layout') return;
          expect(variantEligibility(s.type, s.variant, inv, input.facts).ok, `${ctx}: ${s.type}.${s.variant}`).toBe(true);
          const limit = VARIANT_LIMITS[`${s.type}.${s.variant}`];
          if (limit.required?.includes('media')) expect(s.media.length, `${ctx}: ${s.type}.${s.variant} photo`).toBe(1);
          if (limit.required?.includes('gallery')) expect(s.media.length, ctx).toBeGreaterThanOrEqual(3);
        });
      }
    }
  });

  it('keeps what staff wrote: variant, place in the draft and background', () => {
    const draft = draftOf('classic-political');
    const about = draft.find((p) => p.slug === 'about')!;
    about.sections[0] = {
      type: 'bio',
      variant: 'timeline',
      content: { heading: 'My story', paragraphs: ['Real words.'], milestones: [{ year: '2001', title: 'Joined' }, { year: '2010', title: 'Ran' }, { year: '2020', title: 'Won' }] },
    };
    const input: PlanInput = { pages: draft, facts: { electionDate: false, bio: false, issues: 0 }, assets: [], direction: { locked: null, chosen: null, current: 'civic-classic' } };
    const plan = finalizePlan(input, { direction: null, rationale: null, pages: [{ slug: 'about', sections: [] }] });
    const kept = plan.pages.find((p) => p.slug === 'about')!.sections;
    expect(kept).toEqual([{ mode: 'keep', from: 0, type: 'bio', variant: 'timeline', background: 'alt', media: [] }]);
  });

  it('swaps variants the campaign cannot fill, and says why', () => {
    const input: PlanInput = { pages: draftOf('modern-campaign'), facts: { electionDate: false, bio: true, issues: 3 }, assets: [], direction: { locked: null, chosen: null, current: 'modern-minimal' } };
    const plan = finalizePlan(input, draftProposal(input));
    expect(plan.pages[0].sections[0]).toMatchObject({ type: 'hero', variant: 'statement', cta: 'donate' });
    expect(plan.notes.join(' ')).toContain('hero uses statement instead of splitPortrait');
  });

  it('leaves out what cannot be written, and the pages left empty', () => {
    const input: PlanInput = { pages: draftOf('issue-focused'), facts: { electionDate: false, bio: false, issues: 1 }, assets: [], direction: { locked: null, chosen: null, current: 'hometown' } };
    const plan = finalizePlan(input, draftProposal(input));
    expect(plan.pages.map((p) => p.slug)).toEqual(['', 'contact']);
    expect(plan.notes.some((n) => n.includes('Left out the Issues page'))).toBe(true);
    expect(plan.pages[0].sections.length).toBeGreaterThanOrEqual(4);
  });

  it('gives the best-fitting photos to the slots, using each once where it can', () => {
    const photos: PlanAsset[] = [
      { id: 'a'.repeat(24), kind: 'cutout', alt: '', width: 1200, height: 1600 },
      { id: 'b'.repeat(24), kind: 'landscape', alt: '', width: 1600, height: 900 },
    ];
    const input: PlanInput = { pages: draftOf('modern-campaign'), facts: { electionDate: true, bio: true, issues: 4 }, assets: photos, direction: { locked: null, chosen: null, current: 'modern-minimal' } };
    const plan = finalizePlan(input, draftProposal(input));
    expect(plan.pages[0].sections[0]).toMatchObject({ variant: 'splitPortrait', media: ['a'.repeat(24)] });
  });

  it('takes the direction from the lock, then the user, then the model', () => {
    const base: PlanInput = { pages: draftOf('grassroots'), facts: { electionDate: false, bio: true, issues: 3 }, assets: [], direction: { locked: null, chosen: null, current: 'bold-grassroots' } };
    const p = { ...draftProposal(base), direction: 'hometown' as Direction };
    expect(finalizePlan(base, p)).toMatchObject({ direction: 'hometown', directionSource: 'model' });
    expect(finalizePlan({ ...base, direction: { ...base.direction, chosen: 'civic-classic' } }, p)).toMatchObject({ direction: 'civic-classic', directionSource: 'user' });
    expect(finalizePlan({ ...base, direction: { locked: 'modern-minimal', chosen: 'civic-classic', current: 'hometown' } }, p)).toMatchObject({ direction: 'modern-minimal', directionSource: 'lock' });
    expect(finalizePlan(base, draftProposal(base))).toMatchObject({ direction: 'bold-grassroots', directionSource: 'draft' });
  });
});

function modelAnswering(text: string) {
  return new MockLanguageModelV4({
    modelId: 'anthropic/claude-opus-5.5',
    doGenerate: async () => ({
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: { inputTokens: { total: 900, noCache: 900, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 200, text: 200, reasoning: 0 } },
      warnings: [],
      providerMetadata: { gateway: { cost: '0.02', generationId: 'gen_art' } },
    }),
  });
}

describe('artDirect', () => {
  const ctx = { buildJobId: 'job_1', organizationId: 'org_1' };
  const input = () => ({
    pages: draftOf('grassroots'),
    facts: { electionDate: true, bio: true, issues: 4 },
    assets: [{ id: 'l'.repeat(24), kind: 'landscape', alt: 'Rally', width: 1600, height: 900 }],
    direction: { locked: null, chosen: null, current: 'bold-grassroots' as Direction },
    factsText: 'Candidate: Jordan Rivera',
  });

  it('asks the art-direction model with a menu of what the campaign can support, and logs the call', async () => {
    const answer = {
      direction: 'hometown',
      palette: 'dem-harbor',
      imageTreatment: 'warm',
      header: null,
      rationale: 'Warm and local.',
      pages: [{ slug: '', sections: [{ from: 0, type: 'hero', variant: 'countdown', cta: 'donate' }, { from: 3, type: 'donate', variant: 'band', cta: null }, { from: 2, type: 'signup', variant: 'inline', cta: null }, { from: 1, type: 'layout', variant: 'zigzag', cta: null }] }],
    };
    const model = modelAnswering(JSON.stringify(answer));
    const look: LookInput = {
      party: 'DEMOCRAT',
      current: { brand: '#1d4fd8', accent: '#ffc53d', imageTreatment: 'natural' },
      colorsLocked: false,
      ownColors: false,
      stated: null,
      header: 'solid',
      hasAnnouncement: false,
      electionDate: '2028-11-07',
    };
    const r = await artDirect(ctx, { ...input(), look, seed: 'site_1' }, { model });
    expect(r).toMatchObject({ fallback: false, logId: 'log_1', model: 'anthropic/claude-opus-5.5' });
    expect(r.plan.look).toMatchObject({ palette: 'dem-harbor', brand: '#123b8c', accent: '#ff6f59', colorSource: 'model', imageTreatment: 'warm', header: 'solid' });
    expect(r.plan.look?.announcement?.text).toBe('Election day is Tuesday, November 7, 2028.');
    expect(r.plan).toMatchObject({ direction: 'hometown', directionSource: 'model', rationale: 'Warm and local.' });
    expect(r.plan.pages[0].sections.map((s) => `${s.type}.${s.variant}`).slice(0, 2)).toEqual(['hero.countdown', 'donate.band']);
    expect(db.lLMLog.create.mock.calls[0][0].data).toMatchObject({ stage: 'art_direction', buildJobId: 'job_1' });

    const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(sent).toContain('hero.fullBleed');
    expect(sent).not.toContain('hero.splitPortrait:'); // no portrait uploaded
    expect(sent).not.toContain('hero.collage:');
    expect(sent).toContain('<untrusted_data source=\\"campaign_facts\\">');
    expect(sent).toContain('dem-midnight');
    expect(sent).not.toContain('rep-classic');
  });

  it('PW-247: shows the art director how recent sites look, and a rebuild still reuses its plan', async () => {
    const answer = JSON.stringify({ direction: 'newsprint', palette: null, imageTreatment: null, header: null, pages: [], rationale: 'Apart.' });
    const model = modelAnswering(answer);
    const recentLooks = [{ direction: 'swiss' as const, hero: 'statement', showpiece: 'layout.manifesto', palette: 'dem-sky' }];
    const r = await artDirect(ctx, { ...input(), recentLooks }, { model });
    const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(sent).toContain('RECENT SITES');
    expect(sent).toContain('- swiss, hero.statement, layout.manifesto, dem-sky');
    // Other campaigns' builds do not change this site's cache key.
    expect(await artDirectionInputHash({ ...input(), recentLooks })).toBe(await artDirectionInputHash(input()));
    // How this site will be described to the builds after it.
    expect(recentLookOf(r.plan)).toMatchObject({ direction: 'newsprint', hero: expect.any(String) });
  });

  it('keeps colors a parent org locks and the campaign picked, and uses those its brief states', async () => {
    const base: LookInput = {
      party: 'REPUBLICAN',
      current: { brand: '#224466', accent: '#ddaa33', imageTreatment: 'natural' },
      colorsLocked: true,
      ownColors: true,
      stated: { brand: '#7a1f2b', accent: '#e0a800', source: 'brief', words: 'colors are maroon and gold' },
      header: 'centered',
      hasAnnouncement: true,
      electionDate: null,
    };
    const answer = JSON.stringify({ direction: null, palette: 'rep-flag', imageTreatment: null, header: 'transparent', pages: [], rationale: 'x' });
    const plan = async (look: LookInput) => (await artDirect(ctx, { ...input(), look, seed: 's' }, { model: modelAnswering(answer) })).plan.look!;
    expect(await plan(base)).toMatchObject({ brand: '#224466', accent: '#ddaa33', colorSource: 'lock', header: 'centered', announcement: null });
    expect(await plan({ ...base, colorsLocked: false })).toMatchObject({ brand: '#224466', colorSource: 'campaign' });
    expect(await plan({ ...base, colorsLocked: false, ownColors: false })).toMatchObject({ brand: '#7a1f2b', accent: '#e0a800', colorSource: 'brief' });
    const fromFamily = await plan({ ...base, colorsLocked: false, ownColors: false, stated: null });
    expect(fromFamily).toMatchObject({ palette: 'rep-flag', colorSource: 'model' });
    // A palette from another party is never used: the seed picks one of the party's own.
    const otherParty = await plan({ ...base, party: 'GREEN', colorsLocked: false, ownColors: false, stated: null });
    expect(otherParty.colorSource).toBe('seed');
    expect(otherParty.palette).toMatch(/^green-/);
  });

  it('falls back to the draft when the answer does not fit the schema', async () => {
    const r = await artDirect(ctx, input(), { model: modelAnswering('{"direction": "neon"}') });
    expect(r.fallback).toBe(true);
    expect(r.plan.notes[0]).toContain('could not be used');
    expect(r.plan.issues).toEqual([]);
    expect(db.lLMLog.create).toHaveBeenCalledTimes(1);
  });

  it('throws a failed call, so the workflow step retries it', async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => { throw new Error('gateway timeout'); } });
    await expect(artDirect(ctx, input(), { model })).rejects.toThrow('gateway timeout');
  });
});
