/**
 * SEO-13: every page has exactly one h1, and on the home page it names the
 * candidate: the hero's eyebrow is part of it. A page without a hero promotes
 * its first section's heading, or shows its title as a quiet h1.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { lintComposition, siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';
import { SitePage } from '../src';

const s = sampleSections('GREEN');
const h1s = (html: string) => html.match(/<h1[\s>][\s\S]*?<\/h1>/g) ?? [];
const page = (sections: unknown[], slug = 'about') => {
  const home = sampleSite('GREEN', [s['hero.statement']]) as { pages: unknown[] };
  const spec = siteSpec.parse({ ...home, pages: [...home.pages, { slug, title: 'About', sections }] });
  return { spec, html: renderToStaticMarkup(<SitePage spec={spec} page={spec.pages[1]} context={{ today: SAMPLE.today }} />) };
};

describe('one h1 per page', () => {
  it('on the home page, the hero h1 carries the eyebrow and the headline', () => {
    const hero = { ...s['hero.statement'], content: { ...(s['hero.statement'] as { content: object }).content, eyebrow: 'Jordan Rivera for State Senate', headline: 'Fix the roads first' } } as never;
    const spec = siteSpec.parse(sampleSite('GREEN', [hero]));
    const html = renderToStaticMarkup(<SitePage spec={spec} page={spec.pages[0]} context={{ today: SAMPLE.today }} />);
    expect(h1s(html)).toEqual(['<h1 class="cs-hero-title"><span class="cs-eyebrow">Jordan Rivera for State Senate</span> <span class="cs-h1">Fix the roads first</span></h1>']);
  });

  it("promotes the first section's heading on a page without a hero, and only that one", () => {
    const { html } = page([s['bio.longform'], s['issues.cardGrid']]);
    const all = h1s(html);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatch(/^<h1 class="cs-h2">/);
    expect(html.match(/<h2 class="cs-h2">/g)?.length).toBeGreaterThan(0);
  });

  it('gives a page whose first section has no heading its title as a quiet h1', () => {
    const plain = { ...s['stats.counters'], content: { ...(s['stats.counters'] as { content: object }).content, heading: undefined } } as never;
    const { html } = page([plain]);
    expect(h1s(html)).toEqual(['<h1 class="cs-page-title">About</h1>']);
  });

  it('warns when a hero is not the first section of a page', () => {
    const { spec } = page([s['bio.longform'], s['hero.statement']]);
    expect(lintComposition(spec)).toContainEqual(expect.objectContaining({ severity: 'warning', path: 'pages[1].sections[1]' }));
  });
});
