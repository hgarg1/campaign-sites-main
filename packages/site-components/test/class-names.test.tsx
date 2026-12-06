import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SECTION_VARIANTS, siteSpec, type Section } from '@campaignsites/site-spec';
import { SectionView, SiteRoot } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

/**
 * PW-216: every section element carries `cs-<type>` and `cs-<type>--<variant>`. A component that
 * uses one of those names for its own parts gets the section's styles on them, and the section
 * gets theirs: video tiles were `cs-video`, so their dark overlay and rounded corners covered the
 * whole video section and took the clicks meant for the posters.
 */
describe('section class names', () => {
  const samples = sampleSections('DEMOCRAT');
  const spec = siteSpec.parse(sampleSite('DEMOCRAT', [samples['hero.statement']]));
  const reserved = new Set(
    Object.entries(SECTION_VARIANTS).flatMap(([type, variants]) => [`cs-${type}`, ...(variants as readonly string[]).map((v) => `cs-${type}--${v}`)]),
  );

  it.each(Object.keys(samples))('%s uses no section class below its section element', (key) => {
    const html = renderToStaticMarkup(
      <SiteRoot spec={spec} inlineTheme={false} context={{ today: SAMPLE.today }}>
        <SectionView section={samples[key] as Section} />
      </SiteRoot>,
    );
    const inner = html.replace(/^[\s\S]*?<section\b[^>]*>/, '');
    const used = [...inner.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/));
    expect(used.filter((c) => reserved.has(c))).toEqual([]);
  });
});
