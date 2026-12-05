import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { checkVariantLimits, LAYOUT_FORMATS, siteSpec } from '@campaignsites/site-spec';
import { buildTheme, SitePage } from '../src';
import { sampleLayouts, sampleSections, sampleSite, SAMPLE, SECTION_KEYS } from '../src/fixtures';
import { EXTREME_THEMES, extremeSection, filler } from '../scripts/extremes';

const s = sampleSections('DEMOCRAT');
const layouts = sampleLayouts();
const all = [...SECTION_KEYS.map((k) => s[k]), ...LAYOUT_FORMATS.map((f) => layouts[f])];

describe('extreme token sets (PW-117)', () => {
  it('fills to exact lengths', () => {
    expect(filler(1)).toHaveLength(1);
    expect(filler(160)).toHaveLength(160);
    expect(filler(160)).not.toMatch(/\s$/);
  });

  it.each(['long', 'short'] as const)('every variant stays valid with %s copy, and renders', (mode) => {
    const sections = all.map((x) => extremeSection(x, mode));
    for (const x of sections) expect([`${x.type}.${x.variant}`, checkVariantLimits(x)]).toEqual([`${x.type}.${x.variant}`, []]);
    for (const x of sections) {
      const r = siteSpec.safeParse(sampleSite('DEMOCRAT', [x]));
      expect([`${x.type}.${x.variant}`, r.success ? [] : r.error.issues.slice(0, 3)]).toEqual([`${x.type}.${x.variant}`, []]);
      if (!r.success) continue;
      const html = renderToStaticMarkup(<SitePage spec={r.data} page={r.data.pages[0]} context={{ today: SAMPLE.today }} />);
      expect(html).not.toMatch(/>undefined<|="undefined"|NaN|\[object Object\]/);
    }
  });

  it('long copy is actually longer, short copy shorter', () => {
    const hero = s['hero.statement'];
    const len = (x: unknown) => JSON.stringify(x).length;
    expect(len(extremeSection(hero, 'long'))).toBeGreaterThan(len(hero));
    expect(len(extremeSection(hero, 'short'))).toBeLessThan(len(hero));
  });

  it.each(['dark', 'light'] as const)('the theme engine makes %s brand colors pass contrast', (k) => {
    const spec = siteSpec.parse(sampleSite('DEMOCRAT', [s['hero.statement']]));
    const theme = buildTheme({ ...spec.theme, ...EXTREME_THEMES[k] });
    expect(theme.checks.filter((c) => c.ratio < c.min)).toEqual([]);
  });
});
