import RULES_JSON from './composition-rules.json';
import type { Background } from './common';
import type { SpecIssue } from './site';

/**
 * PW-214: composition rules. How sections combine on a page is decided by
 * rules designers write in composition-rules.json; this file only knows how
 * each kind of rule is checked. The editor shows a broken rule as a warning
 * (staff may break them on purpose), and the art-direction step generates
 * plans that pass every rule.
 *
 * The rules look at a page as a list of composed sections: which variant,
 * which background it ends up on, and whether it carries a donate button.
 * Specs and art-direction plans both reduce to that.
 */

type InventoryKey = 'photos' | 'portrait' | 'cutout' | 'landscape' | 'square' | 'logo';

interface RuleBase {
  id: string;
  message: string;
}
export type CompositionRule =
  | (RuleBase & { kind: 'alternateBackgrounds' })
  | (RuleBase & { kind: 'imageHeavyApart' })
  | (RuleBase & { kind: 'donateWithin'; pages: PageScope; viewports: number; messageNone?: string })
  | (RuleBase & { kind: 'sectionCount'; pages: PageScope; min: number; max: number })
  | (RuleBase & { kind: 'showpiece'; pages: PageScope })
  | (RuleBase & { kind: 'colorBands'; pages: PageScope; min: number; max: number });
type PageScope = 'home' | 'other' | 'all';

export interface Eligibility {
  /** Alternatives: the inventory must meet at least one. */
  media?: Array<Partial<Record<InventoryKey, number>>>;
  fact?: 'electionDate' | 'bio';
  minIssues?: number;
}

export interface CompositionRules {
  reviewed: string | null;
  imageHeavy: string[];
  mobileViewports: Record<string, number> & { default: number };
  rules: CompositionRule[];
  eligibility: Record<string, Eligibility>;
  plannable: Record<string, string[]>;
  fillers: { home: string[] };
  backgrounds: { rotation: Background[]; keepDefault: string[]; strong: Background[]; bandable: string[] };
  showpieces: { keys: string[] };
  signatures: { home: string[] };
  layoutRoles: Record<string, LayoutRole>;
}

/** PW-231: what a generated layout says (composition-rules.json `layoutRoles`). */
export type LayoutRole = 'priorities' | 'plan' | 'story' | 'people';

function withoutComments<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutComments) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => k !== '$comment')
        .map(([k, v]) => [k, withoutComments(v)]),
    ) as T;
  }
  return value;
}

export const COMPOSITION_RULES = withoutComments(RULES_JSON) as unknown as CompositionRules;

/**
 * The background each variant renders on when the spec does not set one. This
 * mirrors the `defaultBg` of each component in site-components, and a test
 * there renders every variant to keep the two in step.
 */
export const DEFAULT_BACKGROUNDS: Readonly<Record<string, Background>> = {
  'hero.statement': 'brand',
  'hero.splitPortrait': 'surface',
  'hero.fullBleed': 'deep',
  'hero.collage': 'alt',
  'hero.countdown': 'deep',
  'hero.poster': 'deep',
  'bio.timeline': 'alt',
  'issues.iconList': 'alt',
  'donate.band': 'brand',
  'donate.amountLadder': 'deep',
  'signup.inline': 'accent',
  'signup.card': 'brand',
  'donationGoal.bar': 'alt',
  'donationGoal.thermometer': 'deep',
  'endorsements.quoteCarousel': 'alt',
  'endorsements.featured': 'deep',
  'votingInfo.checklist': 'alt',
  'contact.split': 'deep',
  'faq.twoColumn': 'alt',
  'stats.counters': 'deep',
  'news.pressKit': 'alt',
  'video.featured': 'deep',
  'events.calendar': 'alt',
  'testimonials.storyCards': 'alt',
  'supporterWall.featured': 'alt',
  'pledge.banner': 'brand',
  'rideToPolls.match': 'alt',
  'storyShare.cards': 'alt',
  'eventRsvp.ticket': 'alt',
  'hostEvent.steps': 'alt',
  'candidateToday.itinerary': 'deep',
  'layout.rail': 'alt',
  'layout.masonry': 'alt',
  'layout.ticker': 'accent',
  'layout.mosaic': 'deep',
  'layout.manifesto': 'brand',
};

export function defaultBackground(type: string, variant: string): Background {
  return DEFAULT_BACKGROUNDS[`${type}.${variant}`] ?? 'surface';
}

export interface ComposedSection {
  type: string;
  variant: string;
  background: Background;
  /** The section carries a donate button (a donate section, or a call to action that targets donate). */
  donate: boolean;
}
export interface ComposedPage {
  slug: string;
  sections: ComposedSection[];
}

const DONATE_TYPES = new Set(['donate', 'donationGoal']);

function hasDonateCta(value: unknown, depth = 0): boolean {
  if (depth > 6 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => hasDonateCta(v, depth + 1));
  const o = value as Record<string, unknown>;
  if (o.target === 'donate' && typeof o.label === 'string') return true;
  return Object.values(o).some((v) => hasDonateCta(v, depth + 1));
}

export function composeSection(s: { type: string; variant: string; style?: { background?: Background }; content?: unknown }): ComposedSection {
  return {
    type: s.type,
    variant: s.variant,
    background: s.style?.background ?? defaultBackground(s.type, s.variant),
    donate: DONATE_TYPES.has(s.type) || hasDonateCta(s.content),
  };
}

export function specComposition(spec: { pages: Array<{ slug: string; sections: Array<Parameters<typeof composeSection>[0]> }> }): ComposedPage[] {
  return spec.pages.map((p) => ({ slug: p.slug, sections: p.sections.map(composeSection) }));
}

export function isImageHeavy(type: string, variant: string): boolean {
  return COMPOSITION_RULES.imageHeavy.includes(`${type}.${variant}`);
}

/** PW-231: a section designed to be a page's memorable moment. */
export function isShowpiece(type: string, variant: string): boolean {
  return COMPOSITION_RULES.showpieces.keys.includes(`${type}.${variant}`);
}

/** PW-232: a strong background (brand, deep, accent): a color band. */
export function isStrong(background: Background): boolean {
  return COMPOSITION_RULES.backgrounds.strong.includes(background);
}

/** PW-232: a variant designers allow on a strong background when the plan picks one. */
export function isBandable(type: string, variant: string): boolean {
  return COMPOSITION_RULES.backgrounds.bandable.includes(`${type}.${variant}`);
}

/** PW-231: what a generated layout of this format says, or null when the pipeline does not generate it. */
export function layoutRole(format: string): LayoutRole | null {
  return COMPOSITION_RULES.layoutRoles[format] ?? null;
}

export function mobileViewports(type: string, variant: string): number {
  return COMPOSITION_RULES.mobileViewports[`${type}.${variant}`] ?? COMPOSITION_RULES.mobileViewports.default;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

function inScope(scope: PageScope, slug: string): boolean {
  return scope === 'all' || (scope === 'home' ? slug === '' : slug !== '');
}

export interface CompositionIssue extends SpecIssue {
  rule: string;
}

/** Checks one rule over every page. Exported so each rule can be tested on its own. */
export function checkRule(rule: CompositionRule, pages: ComposedPage[]): CompositionIssue[] {
  const issues: CompositionIssue[] = [];
  const warn = (path: string, values: Record<string, string | number>, message = rule.message) =>
    issues.push({ severity: 'warning', rule: rule.id, path, message: fill(message, values) });

  pages.forEach((page, pi) => {
    const at = (si: number) => `pages[${pi}].sections[${si}]`;
    switch (rule.kind) {
      case 'alternateBackgrounds':
        page.sections.forEach((s, si) => {
          const prev = page.sections[si - 1];
          if (prev && prev.background === s.background) warn(at(si), { background: s.background });
        });
        break;
      case 'imageHeavyApart':
        page.sections.forEach((s, si) => {
          const prev = page.sections[si - 1];
          if (prev && isImageHeavy(prev.type, prev.variant) && isImageHeavy(s.type, s.variant)) {
            warn(at(si), { previous: `${prev.type} ${prev.variant}`, current: `${s.type} ${s.variant}` });
          }
        });
        break;
      case 'donateWithin': {
        if (!inScope(rule.pages, page.slug)) break;
        let y = 0;
        const first = page.sections.findIndex((s) => {
          if (s.donate) return true;
          y += mobileViewports(s.type, s.variant);
          return false;
        });
        if (first < 0) warn(`pages[${pi}]`, { viewports: rule.viewports }, rule.messageNone ?? rule.message);
        else if (y >= rule.viewports) warn(at(first), { at: Math.round(y * 10) / 10, viewports: rule.viewports });
        break;
      }
      case 'showpiece': {
        if (!inScope(rule.pages, page.slug)) break;
        if (!page.sections.slice(1).some((s) => isShowpiece(s.type, s.variant))) warn(`pages[${pi}]`, {});
        break;
      }
      case 'colorBands': {
        if (!inScope(rule.pages, page.slug)) break;
        const count = page.sections.slice(1).filter((s) => isStrong(s.background)).length;
        if (count < rule.min || count > rule.max) warn(`pages[${pi}]`, { min: rule.min, max: rule.max, count });
        break;
      }
      case 'sectionCount': {
        if (!inScope(rule.pages, page.slug)) break;
        const count = page.sections.length;
        if (count < rule.min || count > rule.max) warn(`pages[${pi}]`, { min: rule.min, max: rule.max, count });
        break;
      }
    }
  });
  return issues;
}

/** Every composition rule, as warnings. */
export function checkComposition(pages: ComposedPage[]): CompositionIssue[] {
  return COMPOSITION_RULES.rules.flatMap((r) => checkRule(r, pages));
}

// ---- What the art-direction step may choose -------------------------------

export type MediaInventory = Record<InventoryKey, number>;

/** Counts a site's uploaded images by kind (SiteAsset.kind). Logos are not photos. */
export function mediaInventory(assets: ReadonlyArray<{ kind: string }>): MediaInventory {
  const inv: MediaInventory = { photos: 0, portrait: 0, cutout: 0, landscape: 0, square: 0, logo: 0 };
  for (const a of assets) {
    if (a.kind === 'logo') inv.logo += 1;
    else if (a.kind === 'portrait' || a.kind === 'cutout' || a.kind === 'landscape' || a.kind === 'square') {
      inv[a.kind] += 1;
      inv.photos += 1;
    }
  }
  return inv;
}

export interface PlanFacts {
  electionDate: boolean;
  bio: boolean;
  issues: number;
  /**
   * ADD-13: component keys this organization may not use (scoped to others).
   * A key without a dot is a whole type. Absent or empty: everything.
   */
  unavailable?: readonly string[];
}

export type EligibilityResult = { ok: true } | { ok: false; reason: string };

export function variantEligibility(type: string, variant: string, inv: MediaInventory, facts: PlanFacts): EligibilityResult {
  if (facts.unavailable?.length && (facts.unavailable.includes(`${type}.${variant}`) || facts.unavailable.includes(type))) {
    return { ok: false, reason: 'it is not available to this organization' };
  }
  const rule = COMPOSITION_RULES.eligibility[`${type}.${variant}`];
  if (!rule) return { ok: true };
  if (rule.fact === 'electionDate' && !facts.electionDate) return { ok: false, reason: 'the election date is not known' };
  if (rule.fact === 'bio' && !facts.bio) return { ok: false, reason: 'the brief does not describe the candidate' };
  if (rule.minIssues !== undefined && facts.issues < rule.minIssues) {
    return { ok: false, reason: `it needs ${rule.minIssues} stated issues (the campaign has ${facts.issues})` };
  }
  if (rule.media && !rule.media.some((need) => Object.entries(need).every(([k, n]) => inv[k as InventoryKey] >= (n ?? 0)))) {
    const options = rule.media.map((need) => Object.entries(need).map(([k, n]) => `${n} ${k}`).join(' and ')).join(' or ');
    return { ok: false, reason: `it needs uploaded photos (${options})` };
  }
  return { ok: true };
}

/** The variants of a type the art-direction step may choose, in the designers' order of preference. */
export function plannableVariants(type: string): readonly string[] {
  return COMPOSITION_RULES.plannable[type] ?? [];
}
