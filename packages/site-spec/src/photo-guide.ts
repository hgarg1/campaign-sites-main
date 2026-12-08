import { COMPOSITION_RULES, type MediaInventory } from './composition';

/**
 * PW-244: what a campaign's photos make possible, for the upload guidance.
 * Computed from the composition rules' media requirements (the same ones the
 * art-direction step obeys), so the guidance cannot drift from what the
 * builder will actually do. Facts (a biography, stated issues) are not
 * considered: this is about photos only.
 */

/** Designs that need photos, in words for the person uploading. Several sections may share one. */
export const PHOTO_DESIGNS: Readonly<Record<string, string>> = {
  'hero.splitPortrait': 'an opening beside the candidate’s portrait',
  'hero.editorial': 'a magazine-cover opening',
  'hero.poster': 'a poster opening, the headline over a photo',
  'hero.fullBleed': 'a full-width photo opening',
  'hero.collage': 'an opening collage of photos',
  'bio.photoLed': 'a biography led by a photo',
  'donate.split': 'donate, sign-up and contact sections beside a photo',
  'signup.split': 'donate, sign-up and contact sections beside a photo',
  'contact.split': 'donate, sign-up and contact sections beside a photo',
  'layout.overlap': 'a wide photo band with the priorities over it',
  'layout.scrolly': 'the plan, step by step, past a photo',
  'layout.editorial': 'the candidate’s story as a magazine spread',
  'layout.mosaic': 'a mosaic of campaign photos',
};

export type PhotoSuggestion = {
  /** What to upload: one portrait, one wide photo, or this many more photos of any kind. */
  add: 'portrait' | 'landscape' | 'photos';
  count: number;
  unlocks: string[];
};

export interface PhotoGuide {
  /** What the photos already allow. */
  open: string[];
  /** What to upload next, and what each would add. Most useful first. */
  next: PhotoSuggestion[];
}

type Need = Partial<Record<keyof MediaInventory, number>>;

function mediaNeeds(key: string): Need[] | null {
  return (COMPOSITION_RULES.eligibility[key]?.media as Need[] | undefined) ?? null;
}

function meets(inv: MediaInventory, needs: Need[]): boolean {
  return needs.some((need) => Object.entries(need).every(([k, n]) => inv[k as keyof MediaInventory] >= (n ?? 0)));
}

const labelsOf = (keys: string[]) => [...new Set(keys.map((k) => PHOTO_DESIGNS[k]))];

export function photoGuide(inv: MediaInventory): PhotoGuide {
  const keys = Object.keys(PHOTO_DESIGNS).filter((k) => mediaNeeds(k));
  const isOpen = (k: string, at: MediaInventory) => meets(at, mediaNeeds(k)!);
  const open = keys.filter((k) => isOpen(k, inv));
  const closed = keys.filter((k) => !isOpen(k, inv));

  const plus = (kind: 'portrait' | 'landscape' | 'square', n = 1): MediaInventory => ({ ...inv, [kind]: inv[kind] + n, photos: inv.photos + n });
  const next: PhotoSuggestion[] = [];
  const taken = new Set<string>();
  for (const kind of ['portrait', 'landscape'] as const) {
    const unlocks = closed.filter((k) => isOpen(k, plus(kind)));
    if (unlocks.length) next.push({ add: kind, count: 1, unlocks: labelsOf(unlocks) });
    unlocks.forEach((k) => taken.add(k));
  }
  // What only more photos of any kind open (the collage, the mosaic), at the fewest that does it.
  for (let n = 1; n <= 5; n++) {
    const unlocks = closed.filter((k) => !taken.has(k) && isOpen(k, plus('square', n)));
    if (!unlocks.length) continue;
    next.push({ add: 'photos', count: n, unlocks: labelsOf(unlocks) });
    unlocks.forEach((k) => taken.add(k));
  }
  next.sort((a, b) => b.unlocks.length - a.unlocks.length || a.count - b.count);
  return { open: labelsOf(open), next };
}
