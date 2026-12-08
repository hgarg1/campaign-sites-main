/**
 * @jest-environment node
 *
 * SEO-43: deleting a site and renaming its slug leave nothing stale serving
 * and hand no address to anyone else; a failed purge is retried; a site the
 * monitor finds serving the wrong release is purged.
 */
const db = {
  website: { findUnique: jest.fn(), findMany: jest.fn(), delete: jest.fn() },
  siteRelease: { count: jest.fn() },
  siteDomain: { findMany: jest.fn() },
  siteTombstone: { findUnique: jest.fn(), upsert: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
  opsJob: { create: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
  siteMonitor: { deleteMany: jest.fn(), upsert: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
  siteCheck: { deleteMany: jest.fn(), create: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@campaignsites/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn() }));
jest.mock('@/lib/domains/site-domains', () => ({ removeDomain: jest.fn() }));
const core = { purgeSite: jest.fn(async () => true), unpublishWebsite: jest.fn(async () => ({ ok: true, changed: true })) };
jest.mock('@campaignsites/provisioning-core', () => core);

import { deleteWebsite, HOLD_MS, isSlugHeld, renameSlug } from '@/lib/site-lifecycle';
import { runSiteMonitor } from '@/lib/site-monitor';
import { purgeBackoffMs, retryPurges } from '@campaignsites/provisioning-core/src/site-purge';

const NOW = new Date('2026-12-09T12:00:00Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

beforeEach(() => {
  jest.clearAllMocks();
  db.siteRelease.count.mockResolvedValue(0);
  db.siteDomain.findMany.mockResolvedValue([]);
  db.siteTombstone.findUnique.mockResolvedValue(null);
  db.website.delete.mockResolvedValue({});
});

describe('slug holds', () => {
  it('holds a slug for another site until the hold ends; the site it belonged to may take it back', async () => {
    db.siteTombstone.findUnique.mockResolvedValue({ websiteId: 'w1', holdUntil: later(1000) });
    expect(await isSlugHeld('jordan', undefined, NOW)).toBe(true);
    expect(await isSlugHeld('jordan', 'w2', NOW)).toBe(true);
    expect(await isSlugHeld('jordan', 'w1', NOW)).toBe(false);
    expect(await isSlugHeld('jordan', undefined, later(2000))).toBe(false);
  });
});

describe('renameSlug', () => {
  const live = { id: 'w1', slug: 'jordan', liveReleaseId: 'r1' };

  it('keeps the old subdomain as a year-long redirect to the new one, and purges both', async () => {
    const apply = jest.fn(async () => 'updated');
    expect(await renameSlug(live, 'jordan-ruiz', apply, NOW)).toEqual({ ok: true, value: 'updated' });
    expect(db.siteTombstone.upsert).toHaveBeenCalledWith({
      where: { key: 'slug:jordan' },
      create: { key: 'slug:jordan', websiteId: 'w1', reason: 'renamed', redirectTo: 'jordan-ruiz.campaign-sites.com', holdUntil: later(HOLD_MS) },
      update: { websiteId: 'w1', reason: 'renamed', redirectTo: 'jordan-ruiz.campaign-sites.com', holdUntil: later(HOLD_MS) },
    });
    // An older rename now points straight at the new address: no chains.
    expect(db.siteTombstone.updateMany).toHaveBeenCalledWith({
      where: { websiteId: 'w1', reason: 'renamed', redirectTo: 'jordan.campaign-sites.com' },
      data: { redirectTo: 'jordan-ruiz.campaign-sites.com' },
    });
    expect(core.purgeSite.mock.calls.map((c) => (c as unknown as [{ slug: string }])[0].slug)).toEqual(['jordan', 'jordan-ruiz']);
  });

  it('leaves nothing behind for a site that was never live', async () => {
    await renameSlug({ ...live, liveReleaseId: null }, 'jordan-ruiz', async () => 1, NOW);
    expect(db.siteTombstone.upsert).not.toHaveBeenCalled();
  });

  it('refuses a slug another site still holds', async () => {
    db.siteTombstone.findUnique.mockResolvedValue({ websiteId: 'w9', holdUntil: later(1000) });
    const apply = jest.fn();
    expect(await renameSlug(live, 'casey', apply, NOW)).toEqual({ ok: false, status: 409, error: 'That slug is already taken' });
    expect(apply).not.toHaveBeenCalled();
  });
});

describe('deleteWebsite', () => {
  const remove = jest.fn();
  const site = {
    id: 'w1',
    slug: 'jordan',
    organizationId: 'o1',
    liveReleaseId: 'r1',
    domains: [{ id: 'd1', hostname: 'jordanforcouncil.com', status: 'ACTIVE' }],
  };

  it('unpublishes, tombstones, purges and detaches before it deletes', async () => {
    db.website.findUnique.mockResolvedValue(site);
    remove.mockResolvedValue({ ok: true, status: 200, value: { removed: ['jordanforcouncil.com'], pending: [], recordsToDelete: [] } });
    expect(await deleteWebsite('w1', { now: NOW, remove })).toEqual({ ok: true });
    expect(core.unpublishWebsite).toHaveBeenCalledWith(site);
    expect(db.siteTombstone.upsert.mock.calls.map((c) => c[0].where.key)).toEqual(['slug:jordan', 'host:jordanforcouncil.com']);
    expect(db.siteTombstone.upsert.mock.calls[0][0].create).toMatchObject({ reason: 'deleted', holdUntil: later(HOLD_MS) });
    expect(core.purgeSite).toHaveBeenCalledWith({ id: 'w1', slug: 'jordan', hostnames: ['jordanforcouncil.com'] });
    expect(remove).toHaveBeenCalledWith({ id: 'w1' }, 'd1');
    expect(db.website.delete).toHaveBeenCalledWith({ where: { id: 'w1' } });
    const order = [core.unpublishWebsite, db.siteTombstone.upsert, core.purgeSite, remove, db.website.delete].map((f) => (f as jest.Mock).mock.invocationCallOrder[0]);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('keeps the site (offline) when a domain cannot be detached yet', async () => {
    db.website.findUnique.mockResolvedValue(site);
    remove.mockResolvedValue({ ok: true, status: 202, value: { removed: [], pending: ['jordanforcouncil.com'], recordsToDelete: [] } });
    expect(await deleteWebsite('w1', { now: NOW, remove })).toMatchObject({ ok: false, status: 502, pendingDomains: ['jordanforcouncil.com'] });
    expect(db.website.delete).not.toHaveBeenCalled();
  });

  it('a site that was never live leaves no tombstone', async () => {
    db.website.findUnique.mockResolvedValue({ ...site, liveReleaseId: null, domains: [] });
    expect(await deleteWebsite('w1', { now: NOW, remove })).toEqual({ ok: true });
    expect(db.siteTombstone.upsert).not.toHaveBeenCalled();
    expect(core.unpublishWebsite).not.toHaveBeenCalled();
  });
});

describe('retryPurges', () => {
  const job = (over: Record<string, unknown> = {}) => ({ id: 'j1', input: { slug: 'jordan', hostnames: [] }, result: { nextAt: NOW.toISOString() }, attempt: 1, ...over });

  it('retries a due purge and completes it', async () => {
    db.opsJob.findMany.mockResolvedValue([job()]);
    const revalidate = jest.fn(async () => true);
    expect(await retryPurges({ now: NOW, revalidate })).toEqual({ purged: 1, pending: 0, failed: 0 });
    expect(revalidate).toHaveBeenCalledWith({ slug: 'jordan', hostnames: [] }, { immediate: true });
    expect(db.opsJob.updateMany).toHaveBeenCalledWith({ where: { id: 'j1', status: 'PENDING' }, data: { status: 'COMPLETED', completedAt: NOW, attempt: 2 } });
  });

  it('waits out the backoff, then backs off further, then gives up', async () => {
    const revalidate = jest.fn(async () => false);
    db.opsJob.findMany.mockResolvedValue([job({ result: { nextAt: later(60_000).toISOString() } })]);
    expect(await retryPurges({ now: NOW, revalidate })).toEqual({ purged: 0, pending: 1, failed: 0 });
    expect(revalidate).not.toHaveBeenCalled();

    db.opsJob.findMany.mockResolvedValue([job({ attempt: 2 })]);
    await retryPurges({ now: NOW, revalidate });
    expect(db.opsJob.updateMany).toHaveBeenLastCalledWith({ where: { id: 'j1', status: 'PENDING' }, data: { attempt: 3, result: { nextAt: later(purgeBackoffMs(3)).toISOString() } } });

    db.opsJob.findMany.mockResolvedValue([job({ attempt: 7 })]);
    expect(await retryPurges({ now: NOW, revalidate })).toEqual({ purged: 0, pending: 0, failed: 1 });
  });

  it('backs off 5, 10, 20 minutes…, never more than six hours', () => {
    expect([1, 2, 3].map(purgeBackoffMs)).toEqual([300_000, 600_000, 1_200_000]);
    expect(purgeBackoffMs(20)).toBe(6 * 3600_000);
  });
});

describe('the site monitor', () => {
  it('purges a site that serves an old release, then checks again', async () => {
    db.website.findMany.mockResolvedValue([
      { id: 'w1', name: 'Jordan', slug: 'jordan', organizationId: 'o1', mode: 'NORMAL', modeChangedAt: null, testSite: false, liveReleaseId: 'rel_new', liveRelease: { spec: {} }, domains: [], monitor: null },
    ]);
    db.siteMonitor.updateMany.mockResolvedValue({ count: 0 });
    const served = ['rel_old', 'rel_new'];
    const fetchFn = jest.fn(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/robots.txt') return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      if (path === '/sitemap.xml') return new Response('<urlset/>', { status: 200 });
      return new Response(`<meta name="cs-release" content="${served.shift()}"/><link rel="canonical" href="https://jordan.campaign-sites.com/"/>`, { status: 200 });
    });
    const purge = jest.fn(async () => true);
    const out = await runSiteMonitor({ now: NOW, fetchFn: fetchFn as unknown as typeof fetch, tlsExpiry: async () => null, sleep: async () => undefined, purge });
    expect(purge).toHaveBeenCalledWith({ id: 'w1', slug: 'jordan', hostnames: ['jordan.campaign-sites.com'] });
    expect(out).toMatchObject({ checked: 1, up: 1 });
  });
});
