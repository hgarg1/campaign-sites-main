/**
 * PW-230: the showcase. Builds every showcase case (eval/showcase/cases.ts)
 * through the real pipeline stages, from the frozen facts to a validated
 * SiteSpec, and writes each spec with its plan notes and design measures to
 * site-components/.gallery/showcase/<label>/. `pnpm --filter
 * @campaignsites/site-components showcase <label>` then renders and shoots
 * them and makes the contact sheet.
 *
 *   pnpm --filter @campaignsites/ai-pipeline eval:showcase            offline: stand-in models, no cost
 *   SHOWCASE_LIVE=1 pnpm --filter @campaignsites/ai-pipeline eval:showcase   the configured models (costs money)
 *   SHOWCASE_LABEL=before …                                          output folder name (default: latest)
 *   SHOWCASE_ONLY=01 …                                               cases whose id starts with this
 *
 * The database is never touched: model calls are logged nowhere.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseSiteSpec, type SiteSpec } from '@campaignsites/site-spec';

const db = vi.hoisted(() => ({
  systemConfig: { findUnique: async () => null },
  lLMLog: { create: async () => ({ id: `showcase_${Math.random().toString(36).slice(2, 10)}` }) },
  $executeRaw: async () => 1,
  $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
}));
vi.mock('@campaignsites/database', () => ({
  prisma: db,
  Prisma: { Decimal: class { constructor(private v: string) {} toString() { return this.v; } } },
}));

// The wizard templates and the party looks are the drafts and themes a build starts from.
import { getTemplate, instantiateTemplate } from '../../site-components/src/templates';
import { donateUrlFor } from '../../site-components/src/fixtures';
import {
  artDirect,
  critiqueDesign,
  assembleGenerated,
  factPages,
  factsText,
  planFactsFrom,
  sectionKey,
  volunteerDestination,
  writeSection,
  type CampaignFacts,
  type PlanAsset,
  type PlanInput,
  type LookInput,
  statedColors,
  type WriteResult,
} from '../src';
import { SHOWCASE_CASES, type ShowcaseCase } from './showcase/cases';

/** As provisioning-core's withGeneratedChrome (which this package cannot import): the header variant, and an announcement for a draft without one. */
function withGeneratedChrome(chrome: Obj, patch: { headerVariant?: string; announcement?: { text: string; tone: string } | null } | undefined): Obj {
  if (!patch) return chrome;
  return {
    ...chrome,
    ...(patch.headerVariant ? { header: { ...(chrome.header as Obj), variant: patch.headerVariant } } : {}),
    ...(patch.announcement && !chrome.announcement ? { announcement: patch.announcement } : {}),
  };
}
import { offlineModels } from './showcase/offline-models';
import { setMetrics, siteMetrics, type SiteMetrics } from './showcase/metrics';

const LIVE = process.env.SHOWCASE_LIVE === '1';
const LABEL = process.env.SHOWCASE_LABEL ?? 'latest';
const ONLY = process.env.SHOWCASE_ONLY;
const OUT = resolve(__dirname, '../../site-components/.gallery/showcase', LABEL);

type Obj = Record<string, unknown>;

/** Photo sizes by kind, as an upload of that kind would have. */
const SIZES = { portrait: [1600, 2000], cutout: [1600, 2000], landscape: [2400, 1600], square: [1800, 1800] } as const;

function assetsFor(c: ShowcaseCase): Array<PlanAsset & { art: string }> {
  return c.photos.map((p, i) => ({ id: `ph${i}-${p.art}`, kind: p.kind, alt: p.alt, width: SIZES[p.kind][0], height: SIZES[p.kind][1], art: p.art }));
}

/** Uploaded-asset references become the placeholder art standing in for them. */
function placeholderPhotos(v: unknown, assets: Array<{ id: string; art: string }>): unknown {
  if (Array.isArray(v)) return v.map((x) => placeholderPhotos(x, assets));
  if (v && typeof v === 'object') {
    const o = Object.fromEntries(Object.entries(v as Obj).map(([k, x]) => [k, placeholderPhotos(x, assets)]));
    if (typeof o.src === 'string' && o.src.startsWith('asset:')) {
      const a = assets.find((x) => x.id === (o.src as string).slice(6));
      if (a) {
        o.src = `placeholder:${a.art}`;
        delete o.width;
        delete o.height;
      }
    }
    return o;
  }
  return v;
}

export interface ShowcaseResult {
  case: ShowcaseCase;
  spec: SiteSpec;
  warnings: string[];
  notes: string[];
  rationale: string | null;
  /** PW-236: the critic's score and problems, and what it changed. */
  critique: { score: number; problems: string[]; applied: string[]; refused: string[] } | null;
  plan: unknown;
  metrics: SiteMetrics;
  live: boolean;
  cost: number;
}

async function build(c: ShowcaseCase): Promise<ShowcaseResult> {
  const frozen = JSON.parse(readFileSync(join(__dirname, 'facts', c.facts), 'utf8')) as { facts: CampaignFacts };
  const facts = frozen.facts;
  const template = getTemplate(c.template);
  if (!template) throw new Error(`No template ${c.template}`);

  const spec0 = instantiateTemplate(template, {
    name: c.name,
    candidateName: facts.candidateName?.value ?? c.name,
    office: facts.office?.value,
    jurisdiction: facts.district?.value,
    party: c.party,
    electionDate: facts.electionDate?.value,
    direction: c.lock?.direction,
    brand: c.lock?.brand ?? c.ownColors?.brand,
    accent: c.lock?.accent ?? c.ownColors?.accent,
  });
  const assets = assetsFor(c);
  const templatePages = spec0.pages.map((p) => ({ slug: p.slug, title: p.title, sections: p.sections as PlanInput['pages'][number]['sections'] }));
  // PW-249: the pages the brief's endorsements, events and voting dates make, as a build adds them.
  const brief = factPages({
    facts,
    pages: templatePages,
    extraNav: spec0.chrome.header.nav.length,
    who: facts.candidateName?.value ?? c.name,
    electionDate: facts.electionDate?.value ?? null,
    today: new Date().toISOString().slice(0, 10),
  });
  const pages = [...templatePages, ...brief.pages];
  const integrations = { donateUrl: donateUrlFor(c.party) };
  const volunteerHref = volunteerDestination(integrations as { volunteerHref?: unknown }, pages);
  const models = LIVE ? null : offlineModels(facts);
  const ctx = { buildJobId: `showcase:${c.id}`, organizationId: 'showcase' };

  // PW-233: the look as a build sees it: a lock's colors and the campaign's own are kept.
  const theme0 = spec0.theme as { brand: string; accent: string; ink?: string; imageTreatment?: string };
  const briefColors = statedColors(c.description);
  const look: LookInput = {
    party: c.party,
    current: { brand: theme0.brand, accent: theme0.accent, ...(theme0.ink ? { ink: theme0.ink } : {}), imageTreatment: (theme0.imageTreatment ?? 'natural') as LookInput['current']['imageTreatment'] },
    colorsLocked: !!(c.lock?.brand || c.lock?.accent),
    ownColors: !!c.ownColors,
    stated: c.ownColors ? null : briefColors ? { ...briefColors, source: 'brief' } : null,
    header: spec0.chrome.header.variant,
    hasAnnouncement: !!spec0.chrome.announcement,
    electionDate: facts.electionDate?.value ?? null,
  };
  const planInput: PlanInput & { factsText: string } = {
    seed: `showcase:${c.id}`,
    look,
    pages,
    facts: planFactsFrom(facts),
    assets,
    direction: { locked: c.lock?.direction ?? null, chosen: null, current: spec0.theme.direction },
    factsText: factsText(facts),
  };
  const directed = await artDirect(ctx, planInput, models ? { model: models.art_direction } : {});
  // PW-236: the critic reviews the plan, as the build does (not a plan from the draft alone).
  const critic = directed.fallback ? null : await critiqueDesign(ctx, planInput, directed.plan, models ? { model: models.design_critic } : {});
  const art = { ...directed, plan: critic?.plan ?? directed.plan };

  const site = {
    name: c.name,
    candidateName: facts.candidateName?.value ?? null,
    office: facts.office?.value ?? null,
    district: facts.district?.value ?? null,
    electionDate: facts.electionDate?.value ?? null,
    contactEmail: 'hello@example.org',
    volunteerHref,
  };
  const written: Record<string, WriteResult> = {};
  for (const page of art.plan.pages) {
    const draft = pages.find((p) => p.slug === page.slug);
    for (const [i, s] of page.sections.entries()) {
      if (s.mode !== 'fill') continue;
      written[sectionKey(page.slug, i)] = await writeSection(
        ctx,
        { page: { slug: page.slug, title: page.title }, section: s, original: s.from !== null ? (draft?.sections[s.from] ?? null) : null, facts, site, description: c.description, assets, describesPage: page.sections.findIndex((x) => x.mode !== 'keep') === i },
        models ? { model: models.generate } : {},
      );
    }
  }

  const assembled = assembleGenerated({ plan: art.plan, pages, written, siteDraft: { site: spec0.site, theme: spec0.theme }, site, footerLinks: brief.footerLinks });
  if (!assembled.ok) throw new Error(`${c.id}: ${assembled.error}`);
  const d = assembled.draft;
  const committee = facts.committeeName?.value ?? c.name;
  const input = {
    ...spec0,
    site: d.site,
    theme: { ...d.theme, ...(c.lock ?? {}) },
    chrome: { ...withGeneratedChrome(spec0.chrome as unknown as Obj, d.chrome), footer: { ...spec0.chrome.footer, paidForBy: `Paid for by ${committee}` } },
    integrations: { ...integrations, ...(volunteerHref ? { volunteerHref } : {}) },
    pages: d.pages.map(({ origins: _o, ...p }) => placeholderPhotos(p, assets)),
  };
  const parsed = parseSiteSpec(input);
  if (!parsed.ok) throw new Error(`${c.id} does not validate: ${parsed.issues.filter((i) => i.severity === 'error').map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  const left = Object.values(written).filter((w) => !w.ok).map((w) => (w.ok ? '' : w.error));
  return {
    case: c,
    spec: parsed.spec,
    warnings: parsed.warnings.map((w) => `${w.path}: ${w.message}`),
    notes: [...art.plan.notes, ...d.notes, ...left],
    rationale: art.plan.rationale,
    critique: critic?.critique ? { score: critic.critique.score, problems: critic.critique.problems, applied: critic.applied, refused: critic.refused } : null,
    plan: art.plan,
    metrics: siteMetrics(c.id, parsed.spec, assets.length),
    live: LIVE,
    cost: 0,
  };
}

const cases = SHOWCASE_CASES.filter((c) => !ONLY || c.id.startsWith(ONLY));
const results: ShowcaseResult[] = [];

describe(`showcase (${LIVE ? 'live models' : 'offline'}) → ${OUT}`, () => {
  for (const c of cases) {
    it(c.id, async () => {
      const r = await build(c);
      mkdirSync(OUT, { recursive: true });
      writeFileSync(join(OUT, `${c.id}.json`), JSON.stringify(r, null, 2));
      results.push(r);
      expect(r.spec.pages.length).toBeGreaterThan(0);
    });
  }
  it('set measures', () => {
    const set = setMetrics(results.map((r) => r.metrics));
    writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({ label: LABEL, live: LIVE, set, sites: results.map((r) => r.metrics) }, null, 2));
    console.log(JSON.stringify(set, null, 2));
  });
});
