import { describe, expect, it } from 'vitest';
import { siteSpec, type PageSection } from '@campaignsites/site-spec';
import { previewDocument, renderedPaths, variantSwitchReport } from '../src/editor';
import { sampleSections, sampleSite } from '../src/fixtures';

const s = sampleSections('DEMOCRAT');
const spec = siteSpec.parse(sampleSite('DEMOCRAT', [s['hero.splitPortrait'], s['issues.cardGrid']]));

describe('editor support (PW-115)', () => {
  it('builds a standalone preview document with the real markup and inert links', () => {
    const html = previewDocument(spec, spec.pages[0], { stylesheet: '/site-preview/site.css?v=1', context: { mediaBase: '/api/x/media/file' } });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('href="/site-preview/site.css?v=1"');
    expect(html).toContain('cs-paidfor');
    expect(html).toContain('pointer-events:none');
    expect(html).not.toMatch(/<script/i);
  });

  it('knows which fields a variant shows', () => {
    const hero = spec.pages[0].sections[0] as PageSection;
    expect(renderedPaths(spec, hero)).toEqual(expect.arrayContaining(['headline', 'media']));
  });

  it('lists the filled-in fields a switch would hide, and what the new variant needs', () => {
    const hero = spec.pages[0].sections[0] as PageSection;
    // A statement hero has no photo: switching hides it (it is kept, not deleted).
    const toStatement = variantSwitchReport(spec, hero, 'statement');
    expect(toStatement.hidden).toContain('media');
    // A collage needs a gallery of 3–5 images.
    const toCollage = variantSwitchReport(spec, hero, 'collage');
    expect(toCollage.issues.map((i) => i.path)).toContain('gallery');
    // Switching to the same layout family hides nothing it shows.
    expect(variantSwitchReport(spec, hero, 'splitPortrait')).toEqual({ hidden: [], issues: [] });
  });

  it('flags text too long for the new variant', () => {
    const hero = { type: 'hero', variant: 'statement', content: { headline: 'x'.repeat(70), primaryCta: { label: 'Donate', target: 'donate' } } } as PageSection;
    expect(variantSwitchReport(spec, hero, 'fullBleed').issues.map((i) => i.path)).toEqual(expect.arrayContaining(['headline', 'media']));
  });
});

describe('variant field usage (PW-115)', () => {
  it('finds the fields a variant never shows, for every variant', async () => {
    const { SECTION_TYPES, variantsOf } = await import('@campaignsites/site-spec');
    const { unusedFields } = await import('../src/editor');
    for (const type of SECTION_TYPES) for (const v of variantsOf(type)) expect(unusedFields(spec, type, v), `${type}.${v}`).not.toBeNull();
    // A statement hero has no photo or gallery; a split-portrait hero shows its photo.
    expect([...unusedFields(spec, 'hero', 'statement')!]).toEqual(expect.arrayContaining(['media', 'gallery']));
    expect(unusedFields(spec, 'hero', 'splitPortrait')!.has('media')).toBe(false);
    expect(unusedFields(spec, 'hero', 'statement')!.has('headline')).toBe(false);
  });
});
