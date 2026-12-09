/**
 * @jest-environment node
 *
 * SEO-30: cached, correct blog and careers pages.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const db = { blogPost: { findMany: jest.fn() }, jobOpening: { findMany: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));

import { getActiveJobs, getPublishedPosts } from '@/lib/public-content';
import { COVER_IMAGE_HOSTS, optimizableCover } from '@/lib/cover-images';
import robots from '@/app/robots';

const WEB = join(__dirname, '../../..');
const read = (p: string) => readFileSync(join(WEB, p), 'utf8');

describe('a failed read during regeneration keeps the last good page', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.DATABASE_URL = 'postgresql://x';
    db.blogPost.findMany.mockRejectedValue(new Error('db down'));
    db.jobOpening.findMany.mockRejectedValue(new Error('db down'));
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it('throws at runtime, so ISR serves the page it had instead of an empty index', async () => {
    delete process.env.NEXT_PHASE;
    await expect(getPublishedPosts()).rejects.toThrow('db down');
    await expect(getActiveJobs()).rejects.toThrow('db down');
  });

  it('gives an empty list during a build, which may have no database', async () => {
    process.env.NEXT_PHASE = 'phase-production-build';
    await expect(getPublishedPosts()).resolves.toEqual([]);
    await expect(getActiveJobs()).resolves.toEqual([]);
  });
});

describe('blog and job pages', () => {
  it('are regenerated hourly and built ahead, without the Redis layer', () => {
    for (const p of ['src/app/blog/[slug]/page.tsx', 'src/app/careers/[slug]/page.tsx']) {
      const src = read(p);
      expect(src).toContain('export const revalidate = 3600;');
      expect(src).toContain('export async function generateStaticParams()');
      expect(src).not.toMatch(/cacheGet|cacheSet/);
    }
  });

  it('tell an applicant a closed role has closed, out of the index', () => {
    const src = read('src/app/careers/[slug]/page.tsx');
    expect(src).toContain('where: { slug }');
    expect(src).toMatch(/if \(!job\.active\) \{\s+return \{ title: `\$\{job\.title\} \(closed\) · Careers`, robots: \{ index: false, follow: true \} \};/);
  });

  it('optimise covers from the hosts next.config.js allows, and only those', () => {
    const config = read('next.config.js');
    const hosts = [...config.matchAll(/hostname: '([^']+)'/g)].map((m) => m[1]);
    expect(hosts).toEqual([...COVER_IMAGE_HOSTS]);
    expect(optimizableCover('https://images.unsplash.com/photo-1?w=1200')).toBe(true);
    expect(optimizableCover('https://example.com/a.jpg')).toBe(false);
    expect(optimizableCover('http://picsum.photos/1200/600')).toBe(false);
    expect(optimizableCover('/uploads/a.jpg')).toBe(false);
  });
});

describe('the rest of SEO-30', () => {
  it('robots.txt has no Host line', () => {
    expect(robots()).not.toHaveProperty('host');
  });

  it('the 404 page does not send the public into the portal', () => {
    expect(read('src/app/not-found.tsx')).not.toContain('/tenant-chooser');
  });

  it('the domain-connect popup is noindex', () => {
    expect(read('src/app/domains/connect/callback/layout.tsx')).toContain('noindex: true');
  });

  it('the manifest names the brand as written and lists only files that exist', () => {
    const manifest = JSON.parse(read('public/manifest.json'));
    expect(manifest.short_name).toBe('CampaignSites');
    expect(manifest.screenshots).toBeUndefined();
    for (const icon of manifest.icons) expect(() => read(`public${icon.src}`)).not.toThrow();
  });
});
