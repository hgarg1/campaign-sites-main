/**
 * @jest-environment node
 *
 * SEO-26: comparison pages state facts about other tools only with a source on
 * that tool's own site, and exist only once a person has checked them.
 */
import { COMPARISONS, PUBLISHED_COMPARISONS, findComparison, isPublished } from '@/content/comparisons';
import { SITE_NAME, TITLE_MAX } from '@/lib/seo';
import { generateStaticParams } from '@/app/compare/[tool]/page';

jest.mock('@/lib/public-content', () => ({ getPublishedPosts: jest.fn(async () => []), getActiveJobs: jest.fn(async () => []), getShowcaseSites: jest.fn(async () => []) }));
import sitemap from '@/app/sitemap';

const OWN_SITE: Record<string, RegExp> = {
  nationbuilder: /^https:\/\/(support\.)?nationbuilder\.com\//,
  squarespace: /^https:\/\/(www|support)\.squarespace\.com\//,
  wix: /^https:\/\/(www|support)\.wix\.com\//,
  wordpress: /^https:\/\/wordpress\.org\//,
};

describe('comparisons', () => {
  it('cover the tools the plan names', () => {
    expect(COMPARISONS.map((c) => c.slug)).toEqual(['nationbuilder', 'squarespace', 'wix', 'wordpress']);
  });

  it.each(COMPARISONS.map((c) => [c.slug, c] as const))('%s: every claim about the tool cites its own site, and the page is fair', (slug, c) => {
    expect(`${c.title} · ${SITE_NAME}`.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(c.description.length).toBeGreaterThanOrEqual(120);
    expect(c.description.length).toBeLessThanOrEqual(155);
    for (const claim of [c.whatItIs, ...c.rows.map((r) => r.them)]) expect(claim.source).toMatch(OWN_SITE[slug]);
    expect(c.whenThem).toContain(c.tool);
    if (c.checked) expect(c.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('do not exist until a person has checked the sources and signed them off', async () => {
    expect(isPublished({ ...COMPARISONS[0], checked: null, reviewedBy: 'Someone' })).toBe(false);
    expect(isPublished({ ...COMPARISONS[0], checked: '2026-12-09', reviewedBy: null })).toBe(false);
    expect(generateStaticParams()).toEqual(PUBLISHED_COMPARISONS.map((c) => ({ tool: c.slug })));
    const urls = (await sitemap()).map((e) => e.url);
    for (const c of COMPARISONS) {
      expect(urls.includes(`https://campaign-sites.com/compare/${c.slug}`)).toBe(isPublished(c));
      expect(!!findComparison(c.slug)).toBe(isPublished(c));
    }
  });
});
