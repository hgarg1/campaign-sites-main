/**
 * @jest-environment node
 *
 * SEO-25: the guides, and the rule that keeps them out of search until a real
 * author is named and someone has reviewed them.
 */
import { AUTHORS } from '@/content/authors';
import { GUIDES, PUBLISHED_GUIDES, isPublished, type Guide } from '@/content/guides';
import { RACES } from '@/content/races';
import { SITE_NAME, TITLE_MAX } from '@/lib/seo';
import { generateMetadata, generateStaticParams } from '@/app/guides/[guide]/page';
import { generateStaticParams as authorParams } from '@/app/authors/[author]/page';

jest.mock('@/lib/public-content', () => ({ getPublishedPosts: jest.fn(async () => []), getActiveJobs: jest.fn(async () => []), getShowcaseSites: jest.fn(async () => []) }));
import sitemap from '@/app/sitemap';

const sentences = (t: string) => t.split(/(?<=[.:!?])\s+/).map((x) => x.trim().toLowerCase()).filter((x) => x.length > 25);
const text = (g: Guide) => [g.description, g.intro, ...g.sections.flatMap((s) => [...s.paragraphs, ...(s.list ?? [])])].join(' ');

describe('guides', () => {
  it('cover the guides the plan names', () => {
    expect(GUIDES.map((g) => g.slug)).toEqual(['campaign-website', 'campaign-website-checklist', 'campaign-website-domain', 'campaign-launch-checklist']);
    expect(generateStaticParams()).toHaveLength(GUIDES.length);
  });

  it.each(GUIDES.map((g) => [g.slug, g] as const))('%s: a title that fits, a full description, links on to races that exist', (_, g) => {
    expect(`${g.title} · ${SITE_NAME}`.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(g.description.length).toBeGreaterThanOrEqual(120);
    expect(g.description.length).toBeLessThanOrEqual(155);
    expect(g.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(g.races.length).toBeGreaterThan(0);
    for (const r of g.races) expect(RACES.map((x) => x.slug)).toContain(r);
    expect(g.sections.length).toBeGreaterThanOrEqual(4);
  });

  it('share no sentence with each other or with the race pages', () => {
    const seen = new Map<string, string>();
    for (const race of RACES) for (const s of sentences([race.intro, ...race.needs.map((n) => n.text), ...race.pages.map((p) => p.text)].join(' '))) seen.set(s, race.slug);
    for (const g of GUIDES) {
      for (const s of sentences(text(g))) {
        expect([s, seen.get(s)]).toEqual([s, undefined]);
        seen.set(s, g.slug);
      }
    }
  });

  it('are noindex and out of the sitemap until a real author is named and they are reviewed', async () => {
    const unpublished = GUIDES.filter((g) => !isPublished(g));
    for (const g of unpublished) expect(generateMetadata({ params: { guide: g.slug } }).robots).toEqual({ index: false, follow: true });
    const urls = (await sitemap()).map((e) => e.url);
    for (const g of unpublished) expect(urls).not.toContain(`https://campaign-sites.com/guides/${g.slug}`);
    for (const g of PUBLISHED_GUIDES) expect(urls).toContain(`https://campaign-sites.com/guides/${g.slug}`);
  });

  it('a reviewed guide still waits for an author who exists', () => {
    expect(isPublished({ ...GUIDES[0], author: 'nobody', reviewedBy: 'Someone' })).toBe(false);
    expect(isPublished({ ...GUIDES[0], author: null, reviewedBy: 'Someone' })).toBe(false);
  });

  it('have a bio page for each author, and no other', () => {
    expect(authorParams()).toEqual(AUTHORS.map((a) => ({ author: a.slug })));
  });
});
