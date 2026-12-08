import type { BandEdge, BandTexture, Direction, ImageTreatment, Party } from './theme';

/**
 * PW-233: the looks a campaign's site can take within its party's styling.
 * Each party has a family of palettes designed to read as that party (blues
 * for Democrats, red and navy for Republicans, gold for Libertarians, greens
 * for Greens) or, for nonpartisan and independent races, to read as no party
 * at all. The first palette of each family is the party's starting look
 * (PARTY_LOOKS in site-components). The art director picks one; the theme
 * engine still checks every color pairing, so any palette here renders
 * accessibly in every direction.
 *
 * A parent org's lock always wins, then colors the campaign chose or stated,
 * and only then a palette from this list.
 */
export interface Palette {
  id: string;
  label: string;
  /** What it looks like, for the art director's menu. */
  note: string;
  brand: string;
  accent: string;
  ink?: string;
}

const p = (id: string, label: string, note: string, brand: string, accent: string, ink?: string): Palette => ({
  id,
  label,
  note,
  brand,
  accent,
  ...(ink ? { ink } : {}),
});

export const PALETTE_FAMILIES: Record<Party, Palette[]> = {
  DEMOCRAT: [
    p('dem-sunflower', 'Sunflower blue', 'bright blue with a sunflower yellow accent', '#1d4fd8', '#ffc53d'),
    p('dem-harbor', 'Harbor', 'deep harbor navy with a warm coral accent', '#123b8c', '#ff6f59'),
    p('dem-sky', 'Sky and mint', 'clear sky blue with a fresh mint-teal accent', '#2f6fed', '#19c3a6'),
    p('dem-midnight', 'Midnight marigold', 'near-black midnight blue with a marigold accent', '#1a2a6c', '#f7b538', '#0b1230'),
    p('dem-cobalt-rose', 'Cobalt and rose', 'saturated cobalt with a rose-pink accent', '#2546c9', '#f25c8a'),
    p('dem-lake', 'Lake and apricot', 'lake blue with a soft apricot accent', '#0b5cad', '#f2a541'),
  ],
  REPUBLICAN: [
    p('rep-classic', 'Navy and red', 'deep navy with a classic red accent', '#1b3a7a', '#c8102e', '#0d1b3d'),
    p('rep-crimson', 'Crimson', 'a crimson brand with a navy accent', '#b3122e', '#1f3b73'),
    p('rep-oxblood', 'Oxblood and brass', 'dark oxblood with a brass-gold accent', '#7a1426', '#d9a441'),
    p('rep-flag', 'Flag navy', 'a darker flag navy with a signal-red accent', '#0f2b5b', '#d62828', '#0a1a38'),
    p('rep-brick', 'Brick and slate', 'brick red with a slate-blue accent', '#a8201a', '#2b4162'),
    p('rep-ranch', 'Ranch red', 'barn red with a wheat-gold accent', '#8b1e1e', '#c9a227'),
  ],
  LIBERTARIAN: [
    p('lib-gold', 'Gold and charcoal', 'liberty gold with charcoal', '#f0b400', '#1f2226', '#1a1c20'),
    p('lib-torch', 'Torch and navy', 'torch gold with a deep navy accent', '#e8a317', '#12355b'),
    p('lib-hivis', 'High visibility', 'hi-vis yellow with black, loud and plain', '#ffcc00', '#111111', '#111111'),
    p('lib-mustard', 'Mustard and teal', 'mustard gold with a teal accent', '#d9a21b', '#0f766e'),
    p('lib-amber', 'Amber and ink', 'amber with an ink-blue accent', '#f59e0b', '#1e2a44', '#141b2d'),
  ],
  GREEN: [
    p('green-forest', 'Forest and sun', 'forest green with a warm sun accent', '#2e7d32', '#f4b942'),
    p('green-pine', 'Pine and coral', 'dark pine with a coral accent', '#1f6f4a', '#ff7a59'),
    p('green-moss', 'Moss and straw', 'olive moss with a straw-gold accent', '#556b2f', '#e9c46a'),
    p('green-emerald', 'Emerald and sky', 'emerald with a sky-blue accent', '#047857', '#38bdf8'),
    p('green-sage', 'Sage and terracotta', 'sage green with a terracotta accent', '#3f7d58', '#e76f51'),
  ],
  INDEPENDENT: [
    p('ind-violet', 'Violet and teal', 'violet with a teal accent: neither red nor blue', '#5b3fb0', '#14b8a6'),
    p('ind-plum', 'Plum and apricot', 'plum with an apricot accent', '#6b2d6b', '#f4a259'),
    p('ind-teal', 'Teal and saffron', 'deep teal with a saffron accent', '#0f766e', '#f9a03f'),
    p('ind-orange', 'Orange and slate', 'signal orange with a slate accent', '#e2591b', '#2d3a4a'),
    p('ind-aubergine', 'Aubergine and lime', 'aubergine with a lime accent', '#4a1d5e', '#9be564'),
  ],
  NONPARTISAN: [
    p('np-civic', 'Civic teal', 'civic teal with a coral accent', '#0f6e69', '#ef6a4c'),
    p('np-evergreen', 'Evergreen and brass', 'evergreen with a brass accent, quiet and serious', '#1d4d3a', '#c99a2e'),
    p('np-slate', 'Slate and marigold', 'slate with a marigold accent', '#2f3e4e', '#f2a93b'),
    p('np-ink', 'Ink and terracotta', 'near-black ink with a terracotta accent', '#23262b', '#c2410c'),
    p('np-plum', 'Plum and gold', 'plum with a gold accent', '#5a2a52', '#e9b44c'),
    p('np-lake', 'Lake and sun', 'lake teal with a sunny accent', '#0e6b7d', '#f2c14e'),
  ],
  OTHER: [
    p('other-ember', 'Ember and slate', 'burnt orange with a slate-blue accent', '#c2541b', '#24476b'),
    p('other-claret', 'Claret and straw', 'claret with a straw accent', '#7b2d26', '#e9c46a'),
    p('other-deep-sea', 'Deep sea', 'deep sea green with a coral accent', '#264653', '#e76f51'),
    p('other-dusk', 'Dusk', 'dusky violet with a peach accent', '#5e548e', '#f4a261'),
  ],
};

export function palettesFor(party: Party | null | undefined): Palette[] {
  return PALETTE_FAMILIES[party ?? 'NONPARTISAN'];
}

export function paletteById(id: string | null | undefined): Palette | null {
  if (!id) return null;
  for (const family of Object.values(PALETTE_FAMILIES)) {
    const found = family.find((x) => x.id === id);
    if (found) return found;
  }
  return null;
}

/** The palette a theme's colors are, if they are one of the party's (case-insensitive). */
export function paletteOf(party: Party | null | undefined, colors: { brand?: string; accent?: string }): Palette | null {
  const b = colors.brand?.toLowerCase();
  const a = colors.accent?.toLowerCase();
  return palettesFor(party).find((x) => x.brand === b && x.accent === a) ?? null;
}

/** Which treatments suit which palettes is a matter of taste; these are the ones on offer. */
export const TREATMENT_NOTES: Partial<Record<ImageTreatment, string>> = {
  natural: 'photos as they are',
  duotone: 'photos in two brand colors, graphic and bold',
  mono: 'black-and-white photos, serious and documentary',
  warm: 'a warm, sunlit grade',
  graded: 'one grade in the brand colors over every photo, so photos from different phones and photographers read as one set',
};

/**
 * PW-241: the band edges and textures that suit each direction, the first the most. A campaign's
 * seed picks one of each, so two sites of one direction need not have the same bands.
 */
export const DIRECTION_BANDS: Record<Direction, { edges: BandEdge[]; textures: BandTexture[] }> = {
  'civic-classic': { edges: ['straight', 'slant'], textures: ['none', 'lines'] },
  'bold-grassroots': { edges: ['slant', 'straight'], textures: ['dots', 'grain'] },
  'modern-minimal': { edges: ['curve', 'straight'], textures: ['none'] },
  hometown: { edges: ['curve', 'straight'], textures: ['grain', 'dots'] },
  newsprint: { edges: ['straight'], textures: ['lines', 'none'] },
  cinematic: { edges: ['straight', 'slant'], textures: ['none'] },
  swiss: { edges: ['straight', 'slant'], textures: ['none', 'lines'] },
};

/** Deterministic choice from a seed: the same campaign always gets the same pick. */
export function seededIndex(seed: string, salt: string, n: number): number {
  let h = 2166136261;
  for (const ch of `${seed}|${salt}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return n > 0 ? (h >>> 0) % n : 0;
}
