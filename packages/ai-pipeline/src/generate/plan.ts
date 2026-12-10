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
  HEADER_VARIANTS,
  IMAGE_TREATMENTS,
  isBandable,
  isShowpiece,
  isStrong,
  layoutRole,
  paletteById,
  paletteOf,
  palettesFor,
  seededIndex,
  DIRECTION_BANDS,
  EXOTIC_LAYOUTS,
  type BandEdge,
  type BandTexture,
  type ImageTreatment,
  type Party,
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

export const PLAN_VERSION = 2;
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

export type HeaderVariant = (typeof HEADER_VARIANTS)[number];

/** PW-233: what decides the site's look beyond its direction. */
export interface LookInput {
  party: Party | null;
  /** The draft's theme as it stands. */
  current: { brand: string; accent: string; ink?: string; imageTreatment: ImageTreatment };
  /** A parent org locks the brand colors (PW-106): they are never changed. */
  colorsLocked: boolean;
  /** The campaign picked its own colors: the theme is not one of its party's palettes. Kept. */
  ownColors: boolean;
  /** PW-234: colors the brief states or the logo carries, used when the campaign has not picked any. */
  stated: { brand: string; accent?: string; source: 'brief' | 'logo'; words?: string } | null;
  /** PW-237: the campaign picked this look from the options: its colors, treatment and header are kept whole. */
  picked?: boolean;
  /** The draft's header and whether it has an announcement bar (staff's are kept). */
  header: HeaderVariant;
  hasAnnouncement: boolean;
  electionDate: string | null;
}

/** PW-247: how another site built on the platform looks, by name only: no content of it. */
export interface RecentLook {
  direction: Direction;
  /** The home page hero's variant. */
  hero: string | null;
  /** The home page's first showpiece, as type.variant. */
  showpiece: string | null;
  palette: string | null;
}

/** The look a plan gives its site, as other builds are told of it. */
export function recentLookOf(plan: ArtPlan): RecentLook {
  const home = plan.pages[0]?.sections ?? [];
  const hero = home.find((s) => s.type === 'hero');
  const showpiece = home.find((s) => s.type !== 'hero' && isShowpiece(s.type, s.variant));
  return {
    direction: plan.direction,
    hero: hero?.variant ?? null,
    showpiece: showpiece ? `${showpiece.type}.${showpiece.variant}` : null,
    palette: plan.look?.palette ?? null,
  };
}

export interface PlanInput {
  /** PW-231: makes the code's own choices differ between campaigns and repeat for one. Defaults to the facts. */
  seed?: string;
  /**
   * PW-247: the looks of sites built recently for other campaigns, newest first, so
   * this one is not their twin. Not part of what decides a rebuild's reuse.
   */
  recentLooks?: RecentLook[];
  /** PW-233: absent, the plan leaves the theme's colors, treatment and chrome as they are. */
  look?: LookInput;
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
  /** PW-231: a generated layout's role (what its cards say). */
  role?: 'priorities' | 'plan' | 'story' | 'people';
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
  /** PW-233: the site's look beyond the direction; null when the plan leaves the theme alone. */
  look: PlannedLook | null;
  /** PW-237: the look in place first, then up to three others the campaign may pick; empty without a look. */
  lookOptions: LookOption[];
}

/** PW-237: one whole look: direction, colors, photo treatment and header. */
export interface LookOption {
  label: string;
  direction: Direction;
  brand: string;
  accent: string;
  ink?: string;
  palette: string | null;
  imageTreatment: ImageTreatment;
  header: HeaderVariant;
  /** PW-241: the edges and texture of its color bands. */
  edge?: BandEdge;
  texture?: BandTexture;
}

export interface PlannedLook {
  brand: string;
  accent: string;
  ink?: string;
  /** The palette the colors come from, when they come from one. */
  palette: string | null;
  colorSource: 'lock' | 'campaign' | 'brief' | 'logo' | 'model' | 'seed';
  imageTreatment: ImageTreatment;
  header: HeaderVariant;
  /** PW-241: the edges and texture of the strong color bands, from what suits the direction. */
  edge: BandEdge;
  texture: BandTexture;
  /** Added to the chrome when the draft has none. */
  announcement: { text: string; tone: 'brand' | 'accent' | 'deep' } | null;
}

/** What the model proposes (art-direction.ts validates the shape first). */
export interface Proposal {
  direction: Direction | null;
  /** PW-233: a palette id from the party's family, a treatment and a header; null leaves the choice to code. */
  palette?: string | null;
  imageTreatment?: ImageTreatment | null;
  header?: HeaderVariant | null;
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
      // The hero and the page's showpieces are lightened last: they are what the page is remembered by.
      .sort(
        (a, b) =>
          Number(a.type === 'hero') - Number(b.type === 'hero') ||
          Number(isShowpiece(a.type, a.variant)) - Number(isShowpiece(b.type, b.variant)) ||
          working.indexOf(b) - working.indexOf(a),
      );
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
/** PW-231: photos a generated layout shows, by format: [the fewest it works with, the most it uses]. */
export const LAYOUT_PHOTOS: Record<string, [number, number]> = {
  bento: [0, 1],
  overlap: [1, 1],
  scrolly: [1, 1],
  editorial: [1, 1],
  diagonal: [0, 0],
  mosaic: [3, 4],
  zigzag: [0, 0],
  manifesto: [0, 0],
};

export function photoSlots(type: string, variant: string): { count: number; kinds: string[] } {
  if (type === 'layout' && LAYOUT_PHOTOS[variant]) {
    return { count: LAYOUT_PHOTOS[variant][1], kinds: variant === 'overlap' ? ['landscape'] : ['landscape', 'square', 'portrait', 'cutout'] };
  }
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
      // A layout from the draft keeps its own photo slots (the writer fills its placeholders).
      if (s.mode !== 'fill' || (s.type === 'layout' && s.from !== null)) continue;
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

const isGeneratedLayout = (w: { type: string; variant: string; mode: SectionMode; from: number | null }) =>
  w.type === 'layout' && w.mode === 'fill' && w.from === null && layoutRole(w.variant) !== null;

const exoticCount = (working: Working[]) => working.filter((w) => w.type === 'layout' && (EXOTIC_LAYOUTS as readonly string[]).includes(w.variant)).length;

/**
 * PW-231: every home page gets a memorable moment after the hero. When the
 * proposal has none, a signature section is added: the campaign's seed picks
 * among the first three the designers prefer that it can fill. One that
 * restates the priorities takes the place of the home page's own issues
 * section, one that tells the story takes the bio's, so nothing is said twice.
 */
function withSignature(working: Working[], inv: MediaInventory, facts: PlanFacts, seed: string, max: number, notes: string[]): Working[] {
  if (working.slice(1).some((w) => isShowpiece(w.type, w.variant))) return working;
  const options = COMPOSITION_RULES.signatures.home.filter((key) => {
    const [type, variant] = key.split('.');
    return variantEligibility(type, variant, inv, facts).ok && !working.some((w) => keyOf(w) === key);
  });
  // A layout when the campaign can fill one; the split donate only for a campaign that cannot.
  const layouts = options.filter((k) => k.startsWith('layout.'));
  const pool = layouts.length ? layouts : options;
  if (!pool.length || (layouts.length && exoticCount(working) >= 2)) return working;
  const key = pool[seededIndex(seed, 'signature', Math.min(3, pool.length))];
  const [type, variant] = key.split('.');
  const signature: Working = { mode: 'fill', from: null, type, variant, fixedBackground: null, keptDonate: false };
  const role = type === 'layout' ? layoutRole(variant) : null;
  const replaces = role === 'priorities' || role === 'plan' ? 'issues' : role === 'story' ? 'bio' : type === 'donate' ? 'donate' : null;
  // A layout already saying the same (a zigzag of the plan, say) is replaced too, so the page says it once.
  const issuesLike = (r: string | null) => r === 'priorities' || r === 'plan';
  const sameRole = (w: Working) => w.type === 'layout' && !!role && (layoutRole(w.variant) === role || (issuesLike(role) && issuesLike(layoutRole(w.variant))));
  const replaced = replaces
    ? (working.find((w) => w.type === replaces && w.mode === 'fill') ?? working.find((w) => w.mode === 'fill' && sameRole(w)))
    : undefined;
  if (replaced && type === 'donate') {
    // The last resort for a thin campaign: its own donate section, split around a photo.
    notes.push(`On the home page, the donate section is split around a photo as its signature moment.`);
    return working.map((w) => (w === replaced ? { ...w, variant, fixedBackground: null } : w));
  }
  if (replaced) {
    notes.push(`On the home page, a ${variant} layout takes the place of the ${replaced.type === 'layout' ? `${replaced.variant} layout` : `${replaced.type} section`} as its signature moment.`);
    return working.map((w) => (w === replaced ? signature : w));
  }
  let out = [...working];
  if (out.length >= max) {
    const drop = [...out].reverse().find((w) => w.mode === 'fill' && w.type !== 'hero' && w.type !== 'donate');
    if (!drop) return working;
    out = out.filter((w) => w !== drop);
    notes.push(`On the home page, a ${variant} ${type} section replaces a ${drop.type} section as its signature moment.`);
  } else notes.push(`Added a ${variant} ${type} section to the home page as its signature moment.`);
  // After the hero and whatever comes straight after it; the order search moves it if it must.
  out.splice(Math.min(2, out.length), 0, signature);
  return out;
}

/**
 * PW-232: one to three home sections after the hero on a strong color. When
 * there are none, bandable sections take one, the signature first, never next
 * to another strong band; deep and brand alternate from the hero's color.
 */
function addColorBands(order: Working[], backgrounds: Background[], seed: string, notes: string[]): void {
  const rule = COMPOSITION_RULES.rules.find((r) => r.kind === 'colorBands');
  const min = rule && rule.kind === 'colorBands' ? rule.min : 1;
  // A photo hero shows its photo, not its color: a band may follow it.
  const photoHero = order[0]?.type === 'hero' && isImageHeavy(order[0].type, order[0].variant);
  const strongAt = (i: number) => i >= 0 && i < backgrounds.length && isStrong(backgrounds[i]) && !(i === 0 && photoHero);
  let count = backgrounds.slice(1).filter((b) => isStrong(b)).length;
  if (count >= min) return;
  const candidates = order
    .map((w, i) => ({ w, i }))
    .filter(({ w, i }) => i > 0 && w.mode === 'fill' && !w.fixedBackground && isBandable(w.type, w.variant))
    .sort((a, b) => Number(isShowpiece(b.w.type, b.w.variant)) - Number(isShowpiece(a.w.type, a.w.variant)) || Number(a.i === order.length - 1) - Number(b.i === order.length - 1) || a.i - b.i);
  const first: Background = backgrounds[0] === 'brand' ? 'deep' : backgrounds[0] === 'deep' ? 'brand' : seededIndex(seed, 'band', 2) ? 'brand' : 'deep';
  for (const { w, i } of candidates) {
    if (count >= min) break;
    if (strongAt(i - 1) || strongAt(i + 1)) continue;
    const color: Background = count % 2 === 0 ? first : first === 'brand' ? 'deep' : 'brand';
    backgrounds[i] = color;
    count++;
    notes.push(`The ${w.type} section on the home page sits on the ${color} color, for rhythm.`);
  }
  // No section stands apart: a band may touch another strong section if their colors differ.
  for (const { w, i } of candidates) {
    if (count >= min) break;
    if (isStrong(backgrounds[i])) continue;
    const color = (['deep', 'brand', 'accent'] as Background[]).find((c) => c !== backgrounds[i - 1] && c !== backgrounds[i + 1]);
    if (!color) continue;
    backgrounds[i] = color;
    count++;
    notes.push(`The ${w.type} section on the home page sits on the ${color} color, for rhythm.`);
  }
}

const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Tuesday, November 7, 2028" from an ISO date. */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${WEEKDAYS_LONG[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${MONTHS_LONG[m - 1]} ${d}, ${y}`;
}

/** Treatments that suit each direction, the first the most. */
const DIRECTION_TREATMENTS: Record<string, ImageTreatment[]> = {
  'civic-classic': ['natural', 'mono', 'warm', 'graded'],
  'bold-grassroots': ['duotone', 'mono', 'natural', 'graded'],
  'modern-minimal': ['natural', 'duotone', 'mono', 'graded'],
  hometown: ['warm', 'natural', 'graded'],
  newsprint: ['mono', 'natural'],
  cinematic: ['graded', 'duotone', 'natural', 'mono'],
  swiss: ['natural', 'mono', 'duotone', 'graded'],
};

/**
 * PW-233: the site's look. A parent org's locked colors and the campaign's own
 * stay; colors the brief states or the logo carries come next (PW-234); then
 * the art director's palette from the party's family, or the seed's. The
 * header goes transparent only over a full-bleed hero, and an election-day
 * bar is added when the date is known and the draft has none.
 */
function chooseLook(look: LookInput, proposal: Proposal, pages: PlannedPage[], direction: Direction, seed: string, notes: string[]): PlannedLook {
  const family = palettesFor(look.party);
  let colors: Pick<PlannedLook, 'brand' | 'accent' | 'ink' | 'palette' | 'colorSource'>;
  const proposed = paletteById(proposal.palette ?? null);
  const kept = { brand: look.current.brand, accent: look.current.accent, ...(look.current.ink ? { ink: look.current.ink } : {}) };
  if (look.colorsLocked) colors = { ...kept, palette: paletteOf(look.party, look.current)?.id ?? null, colorSource: 'lock' };
  else if (look.picked) colors = { ...kept, palette: paletteOf(look.party, look.current)?.id ?? null, colorSource: 'campaign' };
  else if (look.ownColors) colors = { ...kept, palette: null, colorSource: 'campaign' };
  else if (look.stated) {
    // One stated color takes the party palette's accent, or the next one's if the two are alike.
    const accent = look.stated.accent ?? family.map((p) => p.accent).find((a) => a !== look.stated!.brand) ?? family[0].accent;
    colors = { brand: look.stated.brand, accent, palette: null, colorSource: look.stated.source };
    notes.push(`The colors are the campaign's own, from its ${look.stated.source}${look.stated.words ? ` ("${look.stated.words}")` : ''}.`);
  }
  else if (proposed && family.includes(proposed)) colors = { brand: proposed.brand, accent: proposed.accent, ...(proposed.ink ? { ink: proposed.ink } : {}), palette: proposed.id, colorSource: 'model' };
  else {
    if (proposal.palette) notes.push(`The palette ${proposal.palette} is not one of the party's, so the campaign's seed picked one.`);
    const pick = family[seededIndex(seed, 'palette', family.length)];
    colors = { brand: pick.brand, accent: pick.accent, ...(pick.ink ? { ink: pick.ink } : {}), palette: pick.id, colorSource: 'seed' };
  }

  const suits = DIRECTION_TREATMENTS[direction] ?? ['natural'];
  const imageTreatment: ImageTreatment = look.picked
    ? look.current.imageTreatment
    : proposal.imageTreatment && (IMAGE_TREATMENTS as readonly string[]).includes(proposal.imageTreatment)
      ? proposal.imageTreatment
      : suits[seededIndex(seed, 'treatment', suits.length)];

  const hero = pages.find((p) => p.slug === '')?.sections[0];
  const overPhoto = hero?.type === 'hero' && (hero.variant === 'fullBleed' || hero.variant === 'poster');
  let header: HeaderVariant;
  if (look.header !== 'solid' || look.picked) header = look.header;
  else if (proposal.header && (HEADER_VARIANTS as readonly string[]).includes(proposal.header)) header = proposal.header;
  else header = overPhoto ? 'transparent' : direction === 'civic-classic' && seededIndex(seed, 'header', 2) === 0 ? 'centered' : 'solid';
  if (header === 'transparent' && !overPhoto) {
    notes.push('The header stays solid: a transparent header needs a full-bleed photo hero under it.');
    header = 'solid';
  }

  const announcement =
    !look.hasAnnouncement && look.electionDate
      ? { text: `Election day is ${longDate(look.electionDate)}.`, tone: (['deep', 'accent', 'brand'] as const)[seededIndex(seed, 'announce', 3)] }
      : null;
  return { ...colors, imageTreatment, header, ...bandsFor(direction, seed), announcement };
}

/** PW-241: the band edges and texture for a direction: the campaign's seed picks among those that suit it. */
export function bandsFor(direction: Direction, seed: string): { edge: BandEdge; texture: BandTexture } {
  const { edges, textures } = DIRECTION_BANDS[direction];
  return { edge: edges[seededIndex(seed, 'edge', edges.length)], texture: textures[seededIndex(seed, 'texture', textures.length)] };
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
  const seed = input.seed ?? JSON.stringify([input.pages.map((p) => p.slug), facts]);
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
      if (type === 'layout' && original) {
        variant = original.variant;
        const slots = photoSlots(type, variant);
        if (slots.count > 0 && inv.photos === 0) variant = null;
      } else if (type === 'layout') {
        // PW-231: a new layout only in a format the pipeline generates, and only one the campaign can fill.
        variant = plannableVariants('layout').includes(p.variant) && variantEligibility('layout', p.variant, inv, facts).ok ? p.variant : null;
        if (!variant) {
          notes.push(`Left out a ${p.variant} layout on ${where}: the campaign has not given what it needs, or the builder does not write that format.`);
          continue;
        }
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

    if (isHome) working = withSignature(working, inv, facts, seed, max, notes);

    if (working.length === 0) {
      notes.push(`Left out ${where}: none of its sections can be written from what the campaign has given yet.`);
      continue;
    }

    let order = resolveOrder(working, draft.slug, where, min, inv, facts, notes);
    if (isHome && !order.slice(1).some((w) => isShowpiece(w.type, w.variant))) {
      // The order search lightened the page's showpiece away: add a signature that fits, and order again.
      const again = withSignature(order, inv, facts, seed, max, notes);
      if (again !== order) order = resolveOrder(again, draft.slug, where, min, inv, facts, notes);
    }

    const backgrounds = assignBackgrounds(order);
    if (isHome) addColorBands(order, backgrounds, seed, notes);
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
        ...(isGeneratedLayout(w) ? { role: layoutRole(w.variant)! } : {}),
        media: [],
      })),
    });
  }

  assignMedia(pages, input.assets);
  const direction = chooseDirection(input, proposal.direction);
  return {
    version: PLAN_VERSION,
    ...direction,
    ...withLookOptions(input, direction.direction, input.look ? chooseLook(input.look, proposal, pages, direction.direction, seed, notes) : null, pages, seed),
    pages,
    rationale: proposal.rationale,
    notes,
    issues: checkComposition(compositionWithDraft(pages, input.pages)),
  };
}

const DIRECTION_LABELS: Record<Direction, string> = {
  'civic-classic': 'classic',
  hometown: 'hometown',
  newsprint: 'newsprint',
  cinematic: 'cinematic',
  swiss: 'Swiss poster',
  'bold-grassroots': 'bold',
  'modern-minimal': 'modern',
};

function lookLabel(o: Omit<LookOption, 'label'>): string {
  const colors = paletteById(o.palette)?.label ?? 'Your colors';
  return `${colors}, ${DIRECTION_LABELS[o.direction] ?? o.direction}, ${o.imageTreatment} photos`;
}

/**
 * PW-237: the look in place and up to three others built from the same menu,
 * for the campaign to pick from: another palette of the party (unless the
 * colors are fixed), another direction (unless one was locked or chosen), and
 * a photo treatment and header to suit. Each differs from the rest.
 */
function withLookOptions(input: PlanInput, direction: Direction, look: PlannedLook | null, pages: PlannedPage[], seed: string): Pick<ArtPlan, 'look' | 'lookOptions'> {
  if (!look || !input.look) return { look, lookOptions: [] };
  const fixedColors = look.colorSource !== 'model' && look.colorSource !== 'seed';
  const fixedDirection = !!(input.direction.locked || input.direction.chosen);
  const hero = pages.find((p) => p.slug === '')?.sections[0];
  const overPhoto = hero?.type === 'hero' && (hero.variant === 'fullBleed' || hero.variant === 'poster');
  const family = palettesFor(input.look.party).filter((p) => p.id !== look.palette);
  const start = seededIndex(seed, 'options', Math.max(1, family.length));
  const palettes = fixedColors ? [] : [...family.slice(start), ...family.slice(0, start)];
  const others = fixedDirection ? [] : DIRECTIONS.filter((d) => d !== direction);
  const dStart = seededIndex(seed, 'option-directions', Math.max(1, others.length));
  const directions = [...others.slice(dStart), ...others.slice(0, dStart)];

  const current: Omit<LookOption, 'label'> = {
    direction,
    brand: look.brand,
    accent: look.accent,
    ...(look.ink ? { ink: look.ink } : {}),
    palette: look.palette,
    imageTreatment: look.imageTreatment,
    header: look.header,
    edge: look.edge,
    texture: look.texture,
  };
  const options: Array<Omit<LookOption, 'label'>> = [current];
  const key = (o: Omit<LookOption, 'label'>) => [o.direction, o.brand, o.accent, o.imageTreatment, o.header].join('|');
  for (let k = 0; options.length < 4 && k < 6; k++) {
    const palette = palettes.length ? palettes[k % palettes.length] : null;
    // The second option keeps the direction and changes the colors; the others change both, when they may.
    const d = directions.length && (k !== 0 || !palettes.length) ? directions[k % directions.length] : direction;
    const suits = DIRECTION_TREATMENTS[d] ?? ['natural'];
    const treatment = suits.find((t) => t !== look.imageTreatment || suits.length === 1) ?? suits[0];
    const keepHeader = input.look.header !== 'solid';
    const header: HeaderVariant = keepHeader ? input.look.header : overPhoto && k % 2 === 0 ? 'transparent' : d === 'civic-classic' ? 'centered' : 'solid';
    const option: Omit<LookOption, 'label'> = {
      direction: d,
      brand: palette?.brand ?? look.brand,
      accent: palette?.accent ?? look.accent,
      ...((palette ? palette.ink : look.ink) ? { ink: (palette ? palette.ink : look.ink)! } : {}),
      palette: palette?.id ?? look.palette,
      imageTreatment: k % 2 === 1 ? suits[0] : treatment,
      header,
      ...(d === direction ? { edge: look.edge, texture: look.texture } : bandsFor(d, seed)),
    };
    if (!options.some((o) => key(o) === key(option))) options.push(option);
  }
  const lookOptions = options.length > 1 ? options.map((o) => ({ ...o, label: lookLabel(o) })) : [];
  return { look, lookOptions };
}

/** PW-237: the options again after the critic changed the look (the plan's own function, exported for applyCritique). */
export function lookOptionsFor(input: PlanInput, plan: Pick<ArtPlan, 'direction' | 'look' | 'pages'>): LookOption[] {
  const seed = input.seed ?? JSON.stringify([input.pages.map((p) => p.slug), input.facts]);
  return withLookOptions(input, plan.direction, plan.look, plan.pages, seed).lookOptions;
}

/**
 * PW-236: what the design critic may change, all from the same menu the art
 * director had: a section's variant or background, the palette within the
 * party's family, the photo treatment and the header.
 */
export interface Critique {
  /** 1 (forgettable) to 10 (striking), the critic's own score of the plan as it stood. */
  score: number;
  problems: string[];
  changes: Array<{ page: string; index: number; variant: string | null; background: Background | null }>;
  palette: string | null;
  imageTreatment: ImageTreatment | null;
  header: HeaderVariant | null;
}

export interface CritiqueOutcome {
  plan: ArtPlan;
  applied: string[];
  refused: string[];
}

const issueKeys = (issues: CompositionIssue[]) => issues.map((i) => `${i.rule}@${i.path}`);

/**
 * PW-236: applies a critique to a plan. Each change is checked as the art
 * director's proposal is: a variant the campaign can fill, a strong color
 * only on a section designed for one, and no change that breaks a rule the
 * plan kept. What is refused is said, and the plan is otherwise unchanged.
 */
export function applyCritique(input: PlanInput, plan: ArtPlan, critique: Critique): CritiqueOutcome {
  const inv = mediaInventory(input.assets);
  const applied: string[] = [];
  const refused: string[] = [];
  let pages: PlannedPage[] = plan.pages.map((p) => ({ ...p, sections: p.sections.map((s) => ({ ...s, media: [...s.media] })) }));
  const broken = () => new Set(issueKeys(checkComposition(compositionWithDraft(pages, input.pages))));
  const before = broken();

  for (const c of critique.changes.slice(0, 4)) {
    const page = pages.find((p) => p.slug === c.page);
    const s = page?.sections[c.index];
    const where = `${c.page === '' ? 'home' : c.page} #${c.index}`;
    if (!page || !s) {
      refused.push(`${where}: no such section.`);
      continue;
    }
    if (s.mode !== 'fill') {
      refused.push(`${where}: staff wrote this section.`);
      continue;
    }
    const next = { ...s };
    if (c.variant && c.variant !== s.variant) {
      const generated = s.type !== 'layout' || s.from === null;
      const ok = generated && plannableVariants(s.type).includes(c.variant) && variantEligibility(s.type, c.variant, inv, input.facts).ok;
      if (!ok) {
        refused.push(`${where}: ${s.type}.${c.variant} is not on offer for this campaign.`);
        continue;
      }
      next.variant = c.variant;
      if (s.type === 'layout') next.role = layoutRole(c.variant) ?? undefined;
      next.media = [];
    }
    if (c.background && c.background !== s.background) {
      if (s.type === 'hero') {
        refused.push(`${where}: the hero keeps its own background.`);
        continue;
      }
      if (isStrong(c.background) && !isBandable(next.type, next.variant)) {
        refused.push(`${where}: ${next.type}.${next.variant} is not designed for a ${c.background} band.`);
        continue;
      }
      next.background = c.background;
    }
    if (next.variant === s.variant && next.background === s.background) continue;
    const trial = pages.map((p) => (p === page ? { ...p, sections: p.sections.map((x, i) => (i === c.index ? next : x)) } : p));
    const exotic = trial[pages.indexOf(page)].sections.filter((x) => x.type === 'layout' && (EXOTIC_LAYOUTS as readonly string[]).includes(x.variant)).length;
    const prev = pages;
    pages = trial;
    const added = [...broken()].filter((k) => !before.has(k));
    if (added.length || exotic > 2) {
      pages = prev;
      refused.push(`${where}: ${added.length ? `it would break ${added.map((k) => k.split('@')[0]).join(', ')}` : 'too many unusual layouts on one page'}.`);
      continue;
    }
    applied.push(`${where}: ${s.type}.${s.variant} on ${s.background} → ${next.type}.${next.variant} on ${next.background}.`);
  }

  // Photos again for what changed: the same choice as the plan made, so unchanged sections keep theirs.
  for (const p of pages) for (const s of p.sections) if (s.mode === 'fill' && !(s.type === 'layout' && s.from !== null)) s.media = [];
  assignMedia(pages, input.assets);

  let look = plan.look;
  if (look && input.look) {
    look = { ...look };
    if (critique.palette && critique.palette !== look.palette) {
      const p = paletteById(critique.palette);
      if (look.colorSource !== 'model' && look.colorSource !== 'seed') refused.push(`palette: the colors are fixed (${look.colorSource}).`);
      else if (!p || !palettesFor(input.look.party).includes(p)) refused.push(`palette: ${critique.palette} is not one of the party's.`);
      else {
        Object.assign(look, { brand: p.brand, accent: p.accent, palette: p.id, colorSource: 'model' as const });
        if (p.ink) look.ink = p.ink;
        else delete look.ink;
        applied.push(`palette → ${p.id}.`);
      }
    }
    if (critique.imageTreatment && critique.imageTreatment !== look.imageTreatment) {
      look.imageTreatment = critique.imageTreatment;
      applied.push(`photo treatment → ${critique.imageTreatment}.`);
    }
    const hero = pages.find((p) => p.slug === '')?.sections[0];
    const overPhoto = hero?.type === 'hero' && (hero.variant === 'fullBleed' || hero.variant === 'poster');
    if (critique.header && critique.header !== look.header) {
      if (input.look.header !== 'solid') refused.push(`header: staff chose ${input.look.header}.`);
      else if (critique.header === 'transparent' && !overPhoto) refused.push('header: a transparent header needs a full-bleed photo hero.');
      else {
        look.header = critique.header;
        applied.push(`header → ${critique.header}.`);
      }
    }
    if (look.header === 'transparent' && !overPhoto) look.header = 'solid';
  }

  const notes = [
    ...plan.notes,
    `The design critic scored the plan ${critique.score}/10${critique.problems.length ? `: ${critique.problems.join(' ')}` : '.'}`,
    ...applied.map((a) => `The design critic changed ${a}`),
    ...refused.map((r) => `The design critic's change was refused: ${r}`),
  ];
  return {
    plan: {
      ...plan,
      pages,
      look,
      lookOptions: lookOptionsFor(input, { direction: plan.direction, look, pages }),
      notes,
      issues: checkComposition(compositionWithDraft(pages, input.pages)),
    },
    applied,
    refused,
  };
}
