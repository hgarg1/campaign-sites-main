/**
 * SEO-9: one page per issue, at /issues/<issue>, when the issues say enough.
 */
import { describe, expect, it } from 'vitest';
import { issueSlug, siteSpec, withIssuePages, type SiteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { resolvePage, siteMetadata } from '../src/lib/render-site';
import { ogImagePath, sitemapXml, slugFromOgFile, structuredData } from '../src/lib/seo';

const s = sampleSections('GREEN');
const long = (topic: string) =>
  `${topic} matters here because ` + Array.from({ length: 16 }, (_, i) => `point ${i + 1} of the plan is measured and published`).join(', ') + '.';

function specWith(items: Array<{ title: string; body?: string }>): SiteSpec {
  const issues = { ...s['issues.detail'], content: { ...(s['issues.detail'] as { content: object }).content, items: items.map((it) => ({ summary: `Where Jordan stands on ${it.title.toLowerCase()}, in one line that is long enough to describe it.`, ...it })) } };
  const home = sampleSite('GREEN', [s['hero.statement']]) as { pages: unknown[] };
  const page = sampleSite('GREEN', [issues], 'issues') as { pages: unknown[] };
  return siteSpec.parse({ ...home, pages: [...home.pages, ...page.pages] });
}

const three = specWith([
  { title: 'Roads & bridges', body: long('Roads') },
  { title: 'Public schools', body: long('Schools') },
  { title: 'Clean water', body: long('Water') },
  { title: 'Taxes' },
]);

describe('withIssuePages', () => {
  const served = withIssuePages(three);
  const slugs = served.pages.map((p) => p.slug);

  it('gives each issue that says enough a page under /issues, left out of the menu', () => {
    expect(slugs).toEqual(expect.arrayContaining(['issues/roads-and-bridges', 'issues/public-schools', 'issues/clean-water']));
    expect(slugs.filter((x) => x.startsWith('issues/'))).toHaveLength(3);
    const page = served.pages.find((p) => p.slug === 'issues/public-schools')!;
    expect(page.hideFromNav).toBe(true);
    expect(page.title).toBe(`${three.site.candidateName} on Public schools`);
  });

  it('links each issue on the Issues page to its page, and each issue page to the others', () => {
    const items = (served.pages.find((p) => p.slug === 'issues')!.sections[0] as { content: { items: Array<{ href?: string }> } }).content.items;
    expect(items.map((i) => i.href)).toEqual(['/issues/roads-and-bridges', '/issues/public-schools', '/issues/clean-water', undefined]);
    const more = served.pages.find((p) => p.slug === 'issues/clean-water')!.sections[1] as { content: { items: Array<{ href: string }> } };
    expect(more.content.items.map((i) => i.href)).toEqual(['/issues/roads-and-bridges', '/issues/public-schools']);
  });

  it('makes none when fewer than three issues say enough', () => {
    const two = specWith([{ title: 'Roads', body: long('Roads') }, { title: 'Schools', body: long('Schools') }, { title: 'Water', body: 'Short.' }]);
    expect(withIssuePages(two)).toBe(two);
  });

  it('resolves two-segment paths, and nothing deeper', () => {
    expect(resolvePage(served, ['issues', 'clean-water'])).toMatchObject({ kind: 'page', page: { slug: 'issues/clean-water' } });
    expect(resolvePage(served, ['issues', 'clean-water', 'x'])).toBeNull();
    expect(resolvePage(three, ['issues', 'clean-water'])).toBeNull();
  });
});

describe('issue pages when served', () => {
  const site = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec: three, createdAt: '' } };

  it('are in the sitemap and have their own title and canonical address', () => {
    expect(sitemapXml(site)).toContain('/issues/clean-water</loc>');
    const md = siteMetadata(site, ['issues', 'clean-water']);
    expect(md.title).toContain('on Clean water');
    expect(md.alternates?.canonical).toMatch(/\/issues\/clean-water$/);
  });

  it('have a breadcrumb through the Issues page', () => {
    const page = withIssuePages(three).pages.find((p) => p.slug === 'issues/clean-water')!;
    const ld = JSON.stringify(structuredData(withIssuePages(three), 'https://jordan.test', page));
    expect(ld).toMatch(/"position":2,"name":"[^"]+","item":"https:\/\/jordan\.test\/issues"/);
    expect(ld).toContain('"position":3,"name":"Clean water","item":"https://jordan.test/issues/clean-water"');
  });

  it('have a link-preview image address that routes back to them', () => {
    const path = ogImagePath('r', 'issues/clean-water');
    expect(path).toBe('/cs-og/r/issues~clean-water.png');
    expect(slugFromOgFile(path.split('/').pop()!)).toBe('issues/clean-water');
    expect(slugFromOgFile('home.png')).toBe('');
  });
});

describe('issueSlug', () => {
  it('makes a short, plain address', () => {
    expect(issueSlug('Roads & Bridges')).toBe('roads-and-bridges');
    expect(issueSlug('Educación pública')).toBe('educacion-publica');
    expect(issueSlug('A very long issue title that goes on and on about many separate things').length).toBeLessThanOrEqual(60);
  });
});
