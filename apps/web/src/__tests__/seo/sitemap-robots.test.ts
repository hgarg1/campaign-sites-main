/**
 * @jest-environment node
 */
import sitemap from '@/app/sitemap';
import robots from '@/app/robots';
import { getActiveJobs, getPublishedPosts, getShowcaseSites } from '@/lib/public-content';

jest.mock('@/lib/public-content', () => ({
  getPublishedPosts: jest.fn(),
  getActiveJobs: jest.fn(),
  getShowcaseSites: jest.fn(async () => []),
}));

const posts = getPublishedPosts as jest.MockedFunction<typeof getPublishedPosts>;
const jobs = getActiveJobs as jest.MockedFunction<typeof getActiveJobs>;

const post = (slug: string, updatedAt: string) => ({
  id: slug,
  slug,
  title: slug,
  excerpt: '',
  author: 'A',
  tags: [],
  publishedAt: updatedAt,
  updatedAt,
});

const job = (slug: string, updatedAt: string) => ({
  id: slug,
  slug,
  title: slug,
  department: 'Eng',
  location: 'Remote',
  type: 'Full-time',
  description: '',
  featured: false,
  active: true,
  updatedAt,
});

describe('sitemap.xml', () => {
  it('lists the examples gallery only while a campaign is listed in it (SEO-27)', async () => {
    posts.mockResolvedValue([]);
    jobs.mockResolvedValue([]);
    const showcase = getShowcaseSites as jest.MockedFunction<typeof getShowcaseSites>;
    showcase.mockResolvedValueOnce([]);
    expect((await sitemap()).map((e) => e.url)).not.toContain('https://campaign-sites.com/examples');
    showcase.mockResolvedValueOnce([{ name: 'Jordan Avery for Council', office: 'City Council', url: 'https://jordan.example/', image: 'https://jordan.example/cs-og/r/home.png' }]);
    expect((await sitemap()).map((e) => e.url)).toContain('https://campaign-sites.com/examples');
  });

  beforeEach(() => {
    posts.mockResolvedValue([]);
    jobs.mockResolvedValue([]);
  });

  it('lists only canonical https://campaign-sites.com URLs, without duplicates', async () => {
    posts.mockResolvedValue([post('a', '2026-01-01T00:00:00.000Z')]);
    jobs.mockResolvedValue([job('b', '2026-02-01T00:00:00.000Z')]);

    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls.every((url) => url.startsWith('https://campaign-sites.com'))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('adds every published post and active job from the database', async () => {
    posts.mockResolvedValue([post('first-post', '2026-01-01T00:00:00.000Z'), post('second', '2026-03-01T00:00:00.000Z')]);
    jobs.mockResolvedValue([job('engineer', '2026-02-01T00:00:00.000Z')]);

    const entries = await sitemap();
    const byUrl = new Map(entries.map((entry) => [entry.url, entry]));

    expect(byUrl.get('https://campaign-sites.com/blog/first-post')?.lastModified).toEqual(new Date('2026-01-01T00:00:00.000Z'));
    expect(byUrl.has('https://campaign-sites.com/blog/second')).toBe(true);
    expect(byUrl.has('https://campaign-sites.com/careers/engineer')).toBe(true);
    // The index pages carry the date of their newest item.
    expect(byUrl.get('https://campaign-sites.com/blog')?.lastModified).toEqual(new Date('2026-03-01T00:00:00.000Z'));
    expect(byUrl.get('https://campaign-sites.com/careers')?.lastModified).toEqual(new Date('2026-02-01T00:00:00.000Z'));
  });

  it('still serves the static routes when the database returns nothing', async () => {
    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls).toEqual(expect.arrayContaining(['https://campaign-sites.com', 'https://campaign-sites.com/pricing']));
    expect(urls.some((url) => url.includes('/blog/'))).toBe(false);
  });

  it('leaves out an empty blog or careers index, which is noindex (SEO-40)', async () => {
    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls).not.toContain('https://campaign-sites.com/blog');
    expect(urls).not.toContain('https://campaign-sites.com/careers');
  });

  it('never lists private or noindex pages', async () => {
    const urls = (await sitemap()).map((entry) => entry.url);

    for (const path of ['/admin', '/tenant', '/api', '/login', '/welcome', '/change-password', '/tenant-chooser']) {
      expect(urls.some((url) => url.startsWith(`https://campaign-sites.com${path}`))).toBe(false);
    }
  });

  it('does not stamp static pages with a made-up lastModified', async () => {
    const home = (await sitemap()).find((entry) => entry.url === 'https://campaign-sites.com');
    expect(home?.lastModified).toBeUndefined();
  });

  it('encodes slugs', async () => {
    posts.mockResolvedValue([post('a b', '2026-01-01T00:00:00.000Z')]);
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain('https://campaign-sites.com/blog/a%20b');
  });
});

describe('robots.txt', () => {
  it('points at the canonical sitemap and blocks only the private areas', () => {
    const result = robots();
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;

    expect(result.sitemap).toBe('https://campaign-sites.com/sitemap.xml');
    expect(rule.disallow).toEqual(['/admin', '/tenant', '/api/']);
    // Disallowing these would hide their noindex from crawlers.
    for (const path of ['/login', '/welcome', '/change-password']) {
      expect(rule.disallow).not.toContain(path);
    }
  });
});
