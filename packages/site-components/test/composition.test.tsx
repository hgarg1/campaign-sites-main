import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultBackground, pageSection, siteSpec } from '@campaignsites/site-spec';
import { SectionView, SiteRoot } from '../src';
import { sampleLayouts, sampleLive, sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

/**
 * PW-214: the composition rules in site-spec need each variant's default
 * background (DEFAULT_BACKGROUNDS). Render every variant with no style and
 * check the background it actually lands on, so the two cannot drift.
 */
describe('default backgrounds', () => {
  const sections = sampleSections('DEMOCRAT');
  const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sections['hero.statement']]));
  const all = [...Object.values(sections), ...Object.values(sampleLayouts())];

  it.each(all.map((s) => [`${s.type}.${s.variant}`, s] as const))('%s', (_key, s) => {
    const { style: _style, ...unstyled } = s as typeof s & { style?: unknown };
    const html = renderToStaticMarkup(
      <SiteRoot spec={spec} context={{ today: SAMPLE.today, live: sampleLive() }}>
        <SectionView section={pageSection.parse(unstyled)} />
      </SiteRoot>,
    );
    const bg = /<section[^>]*data-bg="([a-z]+)"/.exec(html)?.[1] ?? 'surface';
    expect(bg).toBe(defaultBackground(s.type, s.variant));
  });
});
