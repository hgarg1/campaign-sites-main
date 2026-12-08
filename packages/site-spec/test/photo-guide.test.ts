import { describe, expect, it } from 'vitest';
import { COMPOSITION_RULES, mediaInventory, PHOTO_DESIGNS, photoGuide } from '../src';

const inv = (...kinds: string[]) => mediaInventory(kinds.map((kind) => ({ kind })));

describe('photoGuide (PW-244)', () => {
  it('names every design that needs photos, and only those, from the composition rules', () => {
    const needPhotos = Object.entries(COMPOSITION_RULES.eligibility)
      .filter(([, rule]) => rule.media)
      .map(([k]) => k)
      .sort();
    expect(Object.keys(PHOTO_DESIGNS).sort()).toEqual(needPhotos);
  });

  it('with no photos: a portrait opens the most, a wide photo the rest, three photos the collage', () => {
    const g = photoGuide(inv());
    expect(g.open).toEqual([]);
    expect(g.next[0]).toMatchObject({ add: 'portrait', count: 1 });
    expect(g.next[0].unlocks).toEqual(expect.arrayContaining([PHOTO_DESIGNS['hero.splitPortrait'], PHOTO_DESIGNS['hero.editorial'], PHOTO_DESIGNS['bio.photoLed']]));
    const wide = g.next.find((s) => s.add === 'landscape')!;
    expect(wide.unlocks).toEqual(expect.arrayContaining([PHOTO_DESIGNS['hero.fullBleed'], PHOTO_DESIGNS['layout.overlap']]));
    expect(g.next.find((s) => s.add === 'photos')).toEqual({ add: 'photos', count: 3, unlocks: [PHOTO_DESIGNS['hero.collage'], PHOTO_DESIGNS['layout.mosaic']] });
  });

  it('with a portrait: what it opens, and that a wide photo and two more photos would add', () => {
    const g = photoGuide(inv('portrait'));
    expect(g.open).toEqual(expect.arrayContaining([PHOTO_DESIGNS['hero.splitPortrait'], PHOTO_DESIGNS['hero.poster']]));
    expect(g.next.map((s) => [s.add, s.count])).toEqual([['landscape', 1], ['photos', 2]]);
    expect(g.next[0].unlocks).toEqual([PHOTO_DESIGNS['hero.fullBleed'], PHOTO_DESIGNS['layout.overlap']]);
  });

  it('with wide photos only: the portrait openings are what is missing; a cut-out counts as a portrait', () => {
    expect(photoGuide(inv('landscape', 'landscape', 'landscape')).next).toEqual([
      { add: 'portrait', count: 1, unlocks: [PHOTO_DESIGNS['hero.splitPortrait'], PHOTO_DESIGNS['hero.editorial']] },
    ]);
    expect(photoGuide(inv('landscape', 'landscape', 'cutout')).next).toEqual([]);
  });
});
