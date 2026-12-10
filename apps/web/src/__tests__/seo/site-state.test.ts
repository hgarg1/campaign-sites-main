/**
 * @jest-environment node
 *
 * SEO-42: what each address of a campaign site tells the renderer, which turns
 * it into a status before any cached page (apps/sites/src/lib/site-state.ts).
 */
const db = {
  website: { findUnique: jest.fn() },
  siteDomain: { findUnique: jest.fn() },
  siteRelease: { count: jest.fn() },
  siteTombstone: { findUnique: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@campaignsites/provisioning-core', () => ({ rendererSecret: () => 'x'.repeat(32), hasRendererAuth: (h: string | null) => h === 'Bearer ok' }));

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/render/state/route';
import { siteState } from '@/lib/site-state';

const since = new Date('2026-12-01T00:00:00Z');
const site = (over: Record<string, unknown> = {}) => ({ id: 'w1', slug: 'jordan', mode: 'NORMAL', modeChangedAt: null, liveReleaseId: 'r1', domains: [], ...over });

beforeEach(() => {
  jest.resetAllMocks();
  db.website.findUnique.mockImplementation(async (q: { where: { slug?: string; id?: string } }) => (q.where.slug ? { id: 'w1' } : site()));
  db.siteRelease.count.mockResolvedValue(0);
  db.siteTombstone.findUnique.mockResolvedValue(null);
});

describe('siteState', () => {
  it.each([
    ['NORMAL', { state: 'live' }],
    ['MAINTENANCE', { state: 'maintenance' }],
    ['SUSPENDED', { state: 'suspended', since: since.toISOString() }],
    ['ARCHIVED', { state: 'archived' }],
  ])('a live release in %s mode', async (mode, want) => {
    db.website.findUnique.mockImplementation(async (q: { where: { slug?: string } }) => (q.where.slug ? { id: 'w1' } : site({ mode, modeChangedAt: since })));
    expect(await siteState({ slug: 'jordan' })).toEqual(want);
  });

  it('an unpublished site is gone if it was ever live, else nothing', async () => {
    db.website.findUnique.mockImplementation(async (q: { where: { slug?: string } }) => (q.where.slug ? { id: 'w1' } : site({ liveReleaseId: null })));
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'none' });
    db.siteRelease.count.mockResolvedValue(2);
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'gone' });
    expect(db.siteRelease.count).toHaveBeenCalledWith({ where: { websiteId: 'w1', status: 'SUPERSEDED' } });
  });

  it('a deleted site leaves a tombstone: 410, or a redirect when it moved', async () => {
    db.website.findUnique.mockResolvedValue(null);
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'none' });
    db.siteTombstone.findUnique.mockResolvedValue({ redirectTo: null });
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'gone' });
    expect(db.siteTombstone.findUnique).toHaveBeenLastCalledWith({ where: { key: 'slug:jordan' }, select: { redirectTo: true } });
    db.siteTombstone.findUnique.mockResolvedValue({ redirectTo: 'jordan-ruiz.campaign-sites.com' });
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'redirect', to: 'jordan-ruiz.campaign-sites.com' });
  });

  it('a custom domain counts only while ACTIVE', async () => {
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'ACTIVE' });
    expect(await siteState({ host: 'jordanforcouncil.com' })).toEqual({ state: 'live' });
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'REMOVING' });
    expect(await siteState({ host: 'jordanforcouncil.com' })).toEqual({ state: 'none' });
    expect(db.siteTombstone.findUnique).toHaveBeenLastCalledWith({ where: { key: 'host:jordanforcouncil.com' }, select: { redirectTo: true } });
  });
});

describe('one canonical copy (SEO-45)', () => {
  const withPrimary = (over: Record<string, unknown> = {}) =>
    db.website.findUnique.mockImplementation(async (q: { where: { slug?: string } }) => (q.where.slug ? { id: 'w1' } : site({ domains: [{ hostname: 'jordanforcouncil.com' }], ...over })));

  it('the subdomain and other hosts of a live site redirect to its main address', async () => {
    withPrimary();
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'redirect', to: 'jordanforcouncil.com' });
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'ACTIVE' });
    expect(await siteState({ host: 'www.jordanforcouncil.com' })).toEqual({ state: 'redirect', to: 'jordanforcouncil.com' });
    expect(await siteState({ host: 'jordanforcouncil.com' })).toEqual({ state: 'live' });
  });

  it('an archived site redirects too; maintenance and suspension keep their own answer', async () => {
    withPrimary({ mode: 'ARCHIVED' });
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'redirect', to: 'jordanforcouncil.com' });
    withPrimary({ mode: 'MAINTENANCE' });
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'maintenance' });
    withPrimary({ liveReleaseId: null });
    expect(await siteState({ slug: 'jordan' })).toEqual({ state: 'none' });
  });

  it('a MISCONFIGURED domain keeps serving for 14 days', async () => {
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'MISCONFIGURED', misconfiguredAt: new Date(Date.now() - 3 * 86_400_000) });
    expect(await siteState({ host: 'jordanforcouncil.com' })).toEqual({ state: 'live' });
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'MISCONFIGURED', misconfiguredAt: new Date(Date.now() - 15 * 86_400_000) });
    expect(await siteState({ host: 'jordanforcouncil.com' })).toEqual({ state: 'none' });
  });
});

describe('a removed domain during its hold (SEO-45)', () => {
  const retired = { websiteId: 'w1', status: 'RETIRED', misconfiguredAt: null };
  const withSite = (over: Record<string, unknown> = {}) =>
    db.website.findUnique.mockImplementation(async (q: { where: { slug?: string } }) => (q.where.slug ? { id: 'w1' } : site(over)));

  it('redirects to the main custom domain, or to the <slug> address when there is none', async () => {
    db.siteDomain.findUnique.mockResolvedValue(retired);
    withSite({ domains: [{ hostname: 'jordanforcouncil.com' }] });
    expect(await siteState({ host: 'jordan2026.com' })).toEqual({ state: 'redirect', to: 'jordanforcouncil.com' });
    withSite();
    expect(await siteState({ host: 'jordan2026.com' })).toEqual({ state: 'redirect', to: 'jordan.campaign-sites.com' });
    withSite({ mode: 'ARCHIVED' });
    expect(await siteState({ host: 'jordan2026.com' })).toEqual({ state: 'redirect', to: 'jordan.campaign-sites.com' });
  });

  it("gives the site's own answer when the site is not readable", async () => {
    db.siteDomain.findUnique.mockResolvedValue(retired);
    withSite({ mode: 'MAINTENANCE' });
    expect(await siteState({ host: 'jordan2026.com' })).toEqual({ state: 'maintenance' });
    withSite({ liveReleaseId: null });
    db.siteRelease.count.mockResolvedValue(1);
    expect(await siteState({ host: 'jordan2026.com' })).toEqual({ state: 'gone' });
  });
});

describe('GET /api/render/state', () => {
  const get = (q: string, auth = 'Bearer ok') => GET(new NextRequest(`https://web.test/api/render/state?${q}`, { headers: { authorization: auth } }));

  it('answers the renderer only', async () => {
    expect((await get('slug=jordan', 'Bearer no')).status).toBe(401);
  });

  it('takes exactly one valid slug or host', async () => {
    expect((await get('slug=Bad_Slug')).status).toBe(400);
    expect((await get('slug=a&host=b.com')).status).toBe(400);
    const res = await get('slug=jordan');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: 'live' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
