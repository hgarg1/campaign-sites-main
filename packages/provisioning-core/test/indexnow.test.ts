/** SEO-11: after a publish, IndexNow hears about every page on the canonical host. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  website: { findUnique: vi.fn() },
  siteDomain: { findFirst: vi.fn() },
}));
vi.mock('@campaignsites/database', () => ({ prisma: db, Prisma: {} }));

import { notifyIndexNow } from '../src/indexnow';

const KEY = '3f2a9c1e7b6d4a5f8e0c2b1a9d8e7f60';
const spec = { pages: [{ slug: '' }, { slug: 'about' }] } as never;

beforeEach(() => {
  vi.clearAllMocks();
  db.website.findUnique.mockResolvedValue({ slug: 'jordan', testSite: false, identityConfirmedAt: new Date() });
  db.siteDomain.findFirst.mockResolvedValue(null);
});

describe('notifyIndexNow', () => {
  it('sends every page of the release on the canonical host, with the key location', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 202 }));
    db.siteDomain.findFirst.mockResolvedValue({ hostname: 'jordanforcouncil.com' });
    expect(await notifyIndexNow('w1', spec, { key: KEY, fetchFn: fetchFn as unknown as typeof fetch })).toBe('sent');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.indexnow.org/indexnow');
    expect(JSON.parse(init.body as string)).toEqual({
      host: 'jordanforcouncil.com',
      key: KEY,
      keyLocation: `https://jordanforcouncil.com/${KEY}.txt`,
      urlList: ['https://jordanforcouncil.com/', 'https://jordanforcouncil.com/about'],
    });
  });

  it('uses the subdomain when there is no main custom domain', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 200 }));
    await notifyIndexNow('w1', spec, { key: KEY, fetchFn: fetchFn as unknown as typeof fetch });
    expect(JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).host).toBe('jordan.campaign-sites.com');
  });

  it('sends nothing without a key, for a test site, or before the candidate is confirmed', async () => {
    const fetchFn = vi.fn();
    expect(await notifyIndexNow('w1', spec, { key: null, fetchFn })).toBe('skipped');
    db.website.findUnique.mockResolvedValue({ slug: 'jordan', testSite: true, identityConfirmedAt: new Date() });
    expect(await notifyIndexNow('w1', spec, { key: KEY, fetchFn })).toBe('skipped');
    db.website.findUnique.mockResolvedValue({ slug: 'jordan', testSite: false, identityConfirmedAt: null });
    expect(await notifyIndexNow('w1', spec, { key: KEY, fetchFn })).toBe('skipped');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reports a failure without throwing', async () => {
    const down = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await notifyIndexNow('w1', spec, { key: KEY, fetchFn: down as unknown as typeof fetch })).toBe('failed');
    const refused = vi.fn(async () => new Response(null, { status: 403 }));
    expect(await notifyIndexNow('w1', spec, { key: KEY, fetchFn: refused as unknown as typeof fetch })).toBe('failed');
  });
});
