/**
 * PW-214: the art-direction plan, and the code that makes any proposed plan
 * one that passes the designers' composition rules.
 *
 * A plan says, for each page, which sections appear in which order, with
 * which variant, on which background, and with which uploaded photos. It does
 * not hold copy: PW-206 writes the copy for each planned section afterwards,
 * to that variant's limits.
 *
 * The model proposes (art-direction.ts); `finalizePlan` decides. It keeps
 * what staff wrote, swaps variants the campaign's photos and facts cannot
 * support, fixes section counts, searches for an order that breaks no rule,
 * then assigns backgrounds and photos. A plan with no staff-written sections
 * always passes every rule (the property test checks it). Staff-written
 * sections are kept as they are, so a plan around them can still break a rule;
 * those breaks are reported, as the editor would.
 */
import {
  checkComposition,
  COMPOSITION_RULES,
  composeSection,
  defaultBackground,
  DIRECTIONS,
  hasPlaceholders,
  isImageHeavy,
  isStaffCard,
  mediaInventory,
  mobileViewports,
  plannableVariants,
  variantEligibility,
  VARIANT_LIMITS,
  type Background,
  type ComposedPage,
  type ComposedSection,
  type CompositionIssue,
  type Direction,
  type MediaInventory,
  type PlanFacts,
} from '@campaignsites/site-spec';

export const PLAN_VERSION = 1;
const BACKGROUNDS: Background[] = ['surface', 'alt', 'brand', 'deep', 'accent'];
const HOME_MAX = 9;

export interface DraftSection {
  type: string;
  variant: string;
  style?: { background?: Background };
  content?: unknown;
}
export interface DraftPage {
  slug: string;
  title: string;
  sections: DraftSection[];
}
export interface PlanAsset {
  id: string;
  kind: string;
  alt: string;
  width: number;
  height: number;
}

export interface PlanInput {
  /** The site's current pages, home first. */
  pages: DraftPage[];
  facts: PlanFacts;
  assets: PlanAsset[];
  direction: {
    /** A parent org's lock (PW-106): always wins. */
    locked: Direction | null;
    /** What the user picked in the create wizard. */
    chosen: Direction | null;
    /** What the draft's theme holds now. */
    current: Direction;
  };
}

export type SectionMode =
  /** Staff wrote it, or the pipeline cannot write it (events, endorsements...): copied as it is. */
  | 'keep'
  /** The pipeline writes its copy (PW-206). */
  | 'fill';

export interface PlannedSection {
  mode: SectionMode;
  /** The draft section it comes from, on the same page; null for a new section. */
  from: number | null;
  type: string;
  variant: string;
  background: Background;
  /** Hero only: where the main button goes. The other one becomes the second button. */
  cta?: 'donate' | 'volunteer';
  /** Uploaded image ids for the section's photo slots, in slot order. */
  media: string[];
}
export interface PlannedPage {
  slug: string;
  title: string;
  sections: PlannedSection[];
}
export interface ArtPlan {
  version: number;
  direction: Direction;
  directionSource: 'lock' | 'user' | 'model' | 'draft';
  pages: PlannedPage[];
  /** Why the model chose what it did, in its words; null for a plan code made alone. */
  rationale: string | null;
  /** What code changed from the proposal, and why, for the build timeline. */
  notes: string[];
  /** Rules still broken (only around staff-written sections). */
  issues: CompositionIssue[];
}

/** What the model proposes (art-direction.ts validates the shape first). */
export interface Proposal {
  direction: Direction | null;
  pages: Array<{
    slug: string;
    sections: Array<{ from: number | null; type: string; variant: string; cta?: 'donate' | 'volunteer' | null }>;
  }>;
  rationale: string | null;
}

/** Types the pipeline can write copy for: the plannable ones, plus layouts drafted from a template. */
function canFill(type: string): boolean {
  return plannableVariants(type).length > 0 || type === 'layout';
}

/**
 * PW-216: a layout holding a quote, endorsement, stat, event or news card that
 * still has template text. Only staff can fill those, so the layout is kept for
 * them, template text and all; publishing refuses it until they do.
 */
function awaitsStaff(s: DraftSection): boolean {
  if (s.type !== 'layout') return false;
  const cards = (s.content as { cards?: unknown } | undefined)?.cards;
  return Array.isArray(cards) && cards.some((c) => isStaffCard(c) && hasPlaceholders(c));
}

export function isKept(s: DraftSection): boolean {
  return !hasPlaceholders(s) || !canFill(s.type) || awaitsStaff(s);
}

const keyOf = (s: { type: string; variant: string }) => `${s.type}.${s.variant}`;

/** The first plannable variant of a type this campaign can support, preferring `wanted`. */
function eligibleVariant(type: string, wanted: string | null, inv: MediaInventory, facts: PlanFacts): string | null {
  const options = plannableVariants(type);
  const order = wanted && options.includes(wanted) ? [wanted, ...options.filter((v) => v !== wanted)] : options;
  return order.find((v) => variantEligibility(type, v, inv, facts).ok) ?? null;
}

interface Working {
  mode: SectionMode;
  from: number | null;
  type: string;
  variant: string;
  cta?: 'donate' | 'volunteer';
  /** Kept sections keep their background; fill sections get one later. */
  fixedBackground: Background | null;
  /** Kept sections say themselves whether they carry a donate button. */
  keptDonate: boolean;
}

function composed(w: Working, background: Background = w.fixedBackground ?? defaultBackground(w.type, w.variant)): ComposedSection {
  // A filled hero always gets both buttons, donate and volunteer.
  const donate = w.mode === 'keep' ? w.keptDonate : w.type === 'hero' || w.type === 'donate' || w.type === 'donationGoal';
  return { type: w.type, variant: w.variant, background, donate };
}

/** Rules about order that do not depend on backgrounds; used to prune the search. */
function adjacentOk(prev: Working, cur: Working): boolean {
  if (prev.type === cur.type && cur.type !== 'layout') return false;
  if (isImageHeavy(prev.type, prev.variant) && isImageHeavy(cur.type, cur.variant)) return false;
  // Two kept sections on the same background cannot be fixed by recoloring.
  if (prev.fixedBackground && cur.fixedBackground && prev.fixedBackground === cur.fixedBackground) return false;
  return true;
}

function donateInTime(order: Working[], slug: string): boolean {
  const rule = COMPOSITION_RULES.rules.find((r) => r.kind === 'donateWithin');
  if (!rule || rule.kind !== 'donateWithin') return true;
  const applies = rule.pages === 'all' || (rule.pages === 'home' ? slug === '' : slug !== '');
  if (!applies) return true;
  let y = 0;
  for (const w of order) {
    if (composed(w).donate) return y < rule.viewports;
    y += mobileViewports(w.type, w.variant);
  }
  return false;
}

/**
 * An order of the sections that breaks no ordering rule, as close to the
 * proposed order as possible: a depth-first search that always tries the
 * earliest remaining section first. The hero stays first on the home page.
 */
function arrange(sections: Working[], slug: string, budget = 50_000): Working[] | null {
  const fixedFirst = slug === '' && sections[0]?.type === 'hero' ? [sections[0]] : [];
  const rest = sections.slice(fixedFirst.length);
  const used = new Array(rest.length).fill(false);
  const out: Working[] = [...fixedFirst];
  let steps = 0;
  const dfs = (): boolean => {
    if (++steps > budget) return false;
    if (out.length === sections.length) return donateInTime(out, slug);
    for (let i = 0; i < rest.length; i++) {
      if (used[i]) continue;
      const prev = out[out.length - 1];
      if (prev && !adjacentOk(prev, rest[i])) continue;
      used[i] = true;
      out.push(rest[i]);
      if (dfs()) return true;
      out.pop();
      used[i] = false;
    }
    return false;
  };
  return dfs() ? out : null;
}

/**
 * An order that breaks no rule. When there is none, in turn: swap image-heavy
 * variants for lighter ones of the same type (not the hero first), add a
 * donate section after the hero, and leave out repeated section types. If
 * staff-written sections still make it impossible, the proposed order stands
 * and the plan reports the rules it breaks.
 */
function resolveOrder(
  start: Working[],
  slug: string,
  where: string,
  min: number,
  inv: MediaInventory,
  facts: PlanFacts,
  notes: string[],
): Working[] {
  let working = start;
  let order = arrange(working, slug);

  const heavy = () =>
    working
      .filter((w) => w.mode === 'fill' && w.type !== 'layout' && isImageHeavy(w.type, w.variant))
      .sort((a, b) => Number(a.type === 'hero') - Number(b.type === 'hero') || working.indexOf(b) - working.indexOf(a));
  for (const w of heavy()) {
    if (order) break;
    const lighter = plannableVariants(w.type).find((v) => !isImageHeavy(w.type, v) && variantEligibility(w.type, v, inv, facts).ok);
    if (!lighter) continue;
    notes.push(`On ${where}, ${w.type} uses ${lighter} instead of ${w.variant}: too many photo-led sections in a row.`);
    working = working.map((x) => (x === w ? { ...x, variant: lighter } : x));
    order = arrange(working, slug);
  }

  if (!order && slug === '' && !working.some((w) => composed(w).donate)) {
    const donate: Working = { mode: 'fill', from: null, type: 'donate', variant: 'band', fixedBackground: null, keptDonate: false };
    const withDonate = [working[0], donate, ...working.slice(1)];
    order = arrange(withDonate, slug);
    if (order) {
      working = withDonate;
      notes.push('Added a donate section near the top of the home page.');
    }
  }

  // Repeated types: leave one out, or at the page's minimum swap it for a filler of a type the page lacks.
  while (!order) {
    const counts = new Map<string, number>();
    working.forEach((w) => counts.set(w.type, (counts.get(w.type) ?? 0) + 1));
    const repeat = [...working].reverse().find((w) => w.mode === 'fill' && w.type !== 'layout' && (counts.get(w.type) ?? 0) > 1);
    if (!repeat) break;
    if (working.length > min) {
      working = working.filter((w) => w !== repeat);
      notes.push(`Left out a second ${repeat.type} section on ${where}: it would sit next to the first.`);
    } else {
      const filler = slug === '' ? fillerFor(working, inv, facts, { newTypesOnly: true }) : null;
      if (!filler) break;
      working = working.map((w) => (w === repeat ? filler : w));
      notes.push(`On ${where}, a ${filler.type} section replaces a second ${repeat.type} section, which would sit next to the first.`);
    }
    order = arrange(working, slug);
  }

  return order ?? working;
}

/**
 * The next home page filler the campaign can support and the page does not have yet. Types the
 * page lacks come first: a second section of a type it has can leave no order without neighbours
 * of the same type.
 */
function fillerFor(working: Working[], inv: MediaInventory, facts: PlanFacts, opts: { newTypesOnly?: boolean } = {}): Working | null {
  const eligible = COMPOSITION_RULES.fillers.home.filter((key) => {
    const [type, variant] = key.split('.');
    return variantEligibility(type, variant, inv, facts).ok && !working.some((w) => keyOf(w) === key);
  });
  const fresh = eligible.filter((key) => !working.some((w) => w.type === key.split('.')[0]));
  const key = fresh[0] ?? (opts.newTypesOnly ? undefined : eligible[0]);
  if (!key) return null;
  const [type, variant] = key.split('.');
  return { mode: 'fill', from: null, type, variant, fixedBackground: null, keptDonate: false };
}

/** Backgrounds for fill sections: never the same as a neighbour, the variant's own where designers want it. */
function assignBackgrounds(order: Working[]): Background[] {
  const { rotation, keepDefault } = COMPOSITION_RULES.backgrounds;
  const out: Background[] = [];
  let turn = 0;
  order.forEach((w, i) => {
    if (w.fixedBackground) {
      out.push(w.fixedBackground);
      return;
    }
    const prev = out[i - 1];
    const next = order[i + 1]?.fixedBackground ?? null;
    const own = defaultBackground(w.type, w.variant);
    const rotating = [...rotation.slice(turn % rotation.length), ...rotation.slice(0, turn % rotation.length)];
    const candidates = [...(keepDefault.includes(w.type) ? [own] : []), ...rotating, ...BACKGROUNDS];
    const pick = candidates.find((b) => b !== prev && b !== next) ?? 'surface';
    if (rotation.includes(pick)) turn = rotation.indexOf(pick) + 1;
    out.push(pick);
  });
  return out;
}

/** Photo slots per variant, and the kinds each slot crops well (VARIANT_LIMITS). */
function photoSlots(type: string, variant: string): { count: number; kinds: string[] } {
  const limit = VARIANT_LIMITS[`${type}.${variant}`];
  if (!limit) return { count: 0, kinds: [] };
  const needsGallery = limit.required?.includes('gallery');
  const needsMedia = limit.required?.includes('media');
  if (needsGallery) return { count: limit.count?.gallery?.[1] ?? 3, kinds: ['portrait', 'cutout', 'landscape', 'square'] };
  if (needsMedia || limit.mediaKinds?.media) {
    return { count: 1, kinds: limit.mediaKinds?.media ?? ['landscape', 'square', 'portrait', 'cutout'] };
  }
  return { count: 0, kinds: [] };
}

function assignMedia(pages: PlannedPage[], assets: PlanAsset[]): void {
  const photos = assets.filter((a) => a.kind !== 'logo');
  const uses = new Map<string, number>();
  for (const page of pages) {
    for (const s of page.sections) {
      if (s.mode !== 'fill') continue;
      const slots = photoSlots(s.type, s.variant);
      for (let n = 0; n < slots.count; n++) {
        const fits = photos
          .filter((a) => slots.kinds.includes(a.kind) && !s.media.includes(a.id))
          .sort((a, b) => (uses.get(a.id) ?? 0) - (uses.get(b.id) ?? 0) || slots.kinds.indexOf(a.kind) - slots.kinds.indexOf(b.kind));
        const pick = fits[0];
        if (!pick) break;
        s.media.push(pick.id);
        uses.set(pick.id, (uses.get(pick.id) ?? 0) + 1);
      }
    }
  }
}

export function planComposition(pages: PlannedPage[]): ComposedPage[] {
  return pages.map((p) => ({
    slug: p.slug,
    sections: p.sections.map((s) => ({
      type: s.type,
      variant: s.variant,
      background: s.background,
      donate: s.mode === 'fill' ? s.type === 'hero' || s.type === 'donate' || s.type === 'donationGoal' : false,
    })),
  }));
}

/** The kept sections' own donate buttons are known only from the draft. */
function compositionWithDraft(plan: PlannedPage[], draft: DraftPage[]): ComposedPage[] {
  return planComposition(plan).map((page, pi) => ({
    ...page,
    sections: page.sections.map((c, si) => {
      const s = plan[pi].sections[si];
      if (s.mode !== 'keep' || s.from === null) return c;
      const original = draft.find((d) => d.slug === plan[pi].slug)?.sections[s.from];
      return original ? { ...c, donate: composeSection(original).donate } : c;
    }),
  }));
}

function chooseDirection(input: PlanInput, proposed: Direction | null): Pick<ArtPlan, 'direction' | 'directionSource'> {
  if (input.direction.locked) return { direction: input.direction.locked, directionSource: 'lock' };
  if (input.direction.chosen) return { direction: input.direction.chosen, directionSource: 'user' };
  if (proposed && (DIRECTIONS as readonly string[]).includes(proposed)) return { direction: proposed, directionSource: 'model' };
  return { direction: input.direction.current, directionSource: 'draft' };
}

/** The proposal code makes on its own: the draft as it stands. Used when the model's plan cannot be used. */
export function draftProposal(input: PlanInput): Proposal {
  return {
    direction: null,
    pages: input.pages.map((p) => ({
      slug: p.slug,
      sections: p.sections.map((s, i) => ({ from: i, type: s.type, variant: s.variant, cta: null })),
    })),
    rationale: null,
  };
}

export function finalizePlan(input: PlanInput, proposal: Proposal): ArtPlan {
  const inv = mediaInventory(input.assets);
  const facts = input.facts;
  const notes: string[] = [];
  const pages: PlannedPage[] = [];

  for (const draft of input.pages) {
    const isHome = draft.slug === '';
    const proposed = proposal.pages.find((p) => p.slug === draft.slug)?.sections ?? draftProposal(input).pages.find((p) => p.slug === draft.slug)!.sections;
    const where = isHome ? 'the home page' : `the ${draft.title} page`;
    const seen = new Set<number>();
    let working: Working[] = [];

    for (const p of proposed) {
      const original = p.from !== null && p.from >= 0 ? draft.sections[p.from] : undefined;
      if (p.from !== null && (!original || seen.has(p.from))) continue;
      if (original) seen.add(p.from!);

      if (original && isKept(original)) {
        working.push({
          mode: 'keep',
          from: p.from,
          type: original.type,
          variant: original.variant,
          fixedBackground: composeSection(original).background,
          keptDonate: composeSection(original).donate,
        });
        continue;
      }
      const type = original?.type ?? p.type;
      if (!canFill(type)) continue;
      let variant: string | null;
      if (type === 'layout') {
        if (!original) continue; // layouts come only from the draft
        variant = original.variant;
        const slots = photoSlots(type, variant);
        if (slots.count > 0 && inv.photos === 0) variant = null;
      } else {
        const wanted = original && p.type !== type ? original.variant : p.variant;
        variant = eligibleVariant(type, wanted, inv, facts);
        if (variant && wanted && variant !== wanted && plannableVariants(type).includes(wanted)) {
          const why = variantEligibility(type, wanted, inv, facts);
          if (!why.ok) notes.push(`On ${where}, ${type} uses ${variant} instead of ${wanted}: ${why.reason}.`);
        }
      }
      if (!variant) {
        notes.push(`Left out the ${type} section on ${where}: the campaign has not given what it needs yet.`);
        continue;
      }
      working.push({
        mode: 'fill',
        from: original ? p.from : null,
        type,
        variant,
        ...(type === 'hero' ? { cta: p.cta === 'volunteer' ? 'volunteer' : 'donate' } : {}),
        fixedBackground: null,
        keptDonate: false,
      } as Working);
    }

    // Staff-written sections the proposal left out go back where they were.
    draft.sections.forEach((s, i) => {
      if (seen.has(i) || !isKept(s)) return;
      const c = composeSection(s);
      working.splice(Math.min(i, working.length), 0, { mode: 'keep', from: i, type: s.type, variant: s.variant, fixedBackground: c.background, keptDonate: c.donate });
    });

    // One hero, first on the home page.
    const heroes = working.filter((w) => w.type === 'hero');
    for (const extra of heroes.slice(1)) if (extra.mode === 'fill') working = working.filter((w) => w !== extra);
    if (isHome) {
      const hero = working.find((w) => w.type === 'hero');
      if (hero) working = [hero, ...working.filter((w) => w !== hero)];
      else {
        const variant = eligibleVariant('hero', null, inv, facts) ?? 'statement';
        working.unshift({ mode: 'fill', from: null, type: 'hero', variant, cta: 'donate', fixedBackground: null, keptDonate: false });
        notes.push('Added a hero: the home page starts with one.');
      }
    }

    // Section counts.
    const countRule = COMPOSITION_RULES.rules.find(
      (r) => r.kind === 'sectionCount' && (r.pages === 'all' || (r.pages === 'home') === isHome),
    );
    const [min, max] = countRule && countRule.kind === 'sectionCount' ? [countRule.min, countRule.max] : [1, HOME_MAX];
    if (isHome) {
      while (working.length < min) {
        const filler = fillerFor(working, inv, facts);
        if (!filler) break;
        working.push(filler);
        notes.push(`Added a ${filler.type} section: the home page works best with at least ${min}.`);
      }
    }
    while (working.length > max) {
      const drop = [...working].reverse().find((w) => w.mode === 'fill' && w.type !== 'hero' && w.type !== 'donate');
      if (!drop) break;
      working = working.filter((w) => w !== drop);
      notes.push(`Left out a ${drop.type} section on ${where}: a page works best with at most ${max}.`);
    }

    if (working.length === 0) {
      notes.push(`Left out ${where}: none of its sections can be written from what the campaign has given yet.`);
      continue;
    }

    const order = resolveOrder(working, draft.slug, where, min, inv, facts, notes);

    const backgrounds = assignBackgrounds(order);
    pages.push({
      slug: draft.slug,
      title: draft.title,
      sections: order.map((w, i) => ({
        mode: w.mode,
        from: w.from,
        type: w.type,
        variant: w.variant,
        background: backgrounds[i],
        ...(w.cta ? { cta: w.cta } : {}),
        media: [],
      })),
    });
  }

  assignMedia(pages, input.assets);
  return {
    version: PLAN_VERSION,
    ...chooseDirection(input, proposal.direction),
    pages,
    rationale: proposal.rationale,
    notes,
    issues: checkComposition(compositionWithDraft(pages, input.pages)),
  };
}
