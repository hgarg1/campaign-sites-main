/**
 * @jest-environment node
 *
 * PW-407: what one check of a live site finds, and the shape the admin
 * monitoring page gets. The incident lifecycle over real rows is a sim
 * scenario (`sim/scenarios-site-monitor.ts`).
 */
const db = {
  siteMonitor: { findMany: jest.fn() },
  siteCheck: { count: jest.fn(), aggregate: jest.fn() },
  donateLinkHealth: { count: jest.fn(), aggregate: jest.fn(), findMany: jest.fn() },
  contributionEvent: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
  $queryRaw: jest.fn(),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn() }));
jest.mock('@/lib/build-notifications', () => ({ platformDomain: () => 'campaign-sites.com' }));

import { monitoringAlerts, monitoringHealth, probeSite, releaseMarker } from '@/lib/site-monitor';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const DAY = 86_400_000;
const page = (release: string | null, footer = 'Paid for by Jordan for Congress') =>
  `<html><head>${release ? `<meta name="cs-release" content="${release}"/>` : ''}</head><body><footer>${footer}</footer></body></html>`;
const html = (status: number, body: string) => (async () => new Response(body, { status, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
const deps = (fetchFn: typeof fetch, tlsDays: number | null = 60) => ({
  fetchFn,
  clock: () => NOW,
  tlsExpiry: async () => (tlsDays === null ? null : new Date(NOW + tlsDays * DAY)),
});
const expectRel = { releaseId: 'rel_live', paidForBy: 'Paid for by Jordan for Congress', markerSeen: true };

describe('releaseMarker', () => {
  it('reads the cs-release meta tag in either attribute order, and nothing else', () => {
    expect(releaseMarker('<meta name="cs-release" content="rel_1">')).toBe('rel_1');
    expect(releaseMarker("<meta content='rel_2' name='cs-release' />")).toBe('rel_2');
    expect(releaseMarker('<meta name="description" content="rel_3"><p>cs-release</p>')).toBeNull();
  });
});

describe('probeSite', () => {
  it('a 200 page with the live release and the disclaimer, on a fresh certificate, is ok', async () => {
    const r = await probeSite('jordan.example', expectRel, deps(html(200, page('rel_live'))));
    expect(r).toMatchObject({ ok: true, statusCode: 200, servedReleaseId: 'rel_live', problems: [] });
  });

  it('a different release is flagged', async () => {
    const r = await probeSite('jordan.example', expectRel, deps(html(200, page('rel_old'))));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain('rel_old');
  });

  it('a missing marker is a problem only once a marker has been seen', async () => {
    expect((await probeSite('j.example', expectRel, deps(html(200, page(null))))).problems.join()).toMatch(/release marker/);
    expect((await probeSite('j.example', { ...expectRel, markerSeen: false }, deps(html(200, page(null))))).ok).toBe(true);
  });

  it('the disclaimer must be on the home page, with entities decoded', async () => {
    expect((await probeSite('j.example', expectRel, deps(html(200, page('rel_live', 'Hello'))))).problems.join()).toMatch(/Paid for by/);
    const spec = { ...expectRel, paidForBy: 'Paid for by Smith & Sons PAC' };
    expect((await probeSite('j.example', spec, deps(html(200, page('rel_live', 'Paid for by Smith &amp; Sons PAC'))))).ok).toBe(true);
  });

  it('an error status, a timeout and a certificate close to expiry are problems', async () => {
    const down = await probeSite('j.example', expectRel, deps(html(503, 'oops')));
    expect(down.problems).toEqual(['the home page answered HTTP 503']);

    const silent = await probeSite('j.example', expectRel, deps((async () => { throw new Error('aborted'); }) as unknown as typeof fetch));
    expect(silent).toMatchObject({ ok: false, statusCode: null, latencyMs: null });

    const tls = await probeSite('j.example', expectRel, deps(html(200, page('rel_live')), 3));
    expect(tls.problems).toEqual(['the TLS certificate expires in 3 days']);
    const expired = await probeSite('j.example', expectRel, deps(html(200, page('rel_live')), -2));
    expect(expired.problems).toEqual(['the TLS certificate has expired']);
    expect((await probeSite('j.example', expectRel, deps(html(200, page('rel_live')), null))).ok).toBe(true);
  });
});

describe('the admin monitoring page', () => {
  it('health reports measured figures, and N/A rather than an invented number', async () => {
    db.siteMonitor.findMany.mockResolvedValue([
      { status: 'up', lastCheckedAt: new Date(NOW - 60_000) },
      { status: 'down', lastCheckedAt: new Date(NOW - 30_000) },
    ]);
    db.siteCheck.count.mockResolvedValueOnce(8).mockResolvedValueOnce(6);
    db.siteCheck.aggregate.mockResolvedValue({ _avg: { latencyMs: 412.4 } });
    db.donateLinkHealth.count.mockResolvedValueOnce(4).mockResolvedValueOnce(0);
    db.donateLinkHealth.aggregate.mockResolvedValue({ _max: { lastCheckedAt: null } });
    db.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const [sites, links, database] = await monitoringHealth(new Date(NOW));
    expect(sites).toMatchObject({ name: 'Live sites', status: 'DEGRADED', uptime: 75, latency: 412, load: 50, lastChecked: new Date(NOW - 30_000).toISOString() });
    expect(links).toMatchObject({ name: 'Donate links', status: 'UP', uptime: null, latency: null, load: 0 });
    expect(database).toMatchObject({ name: 'Database', status: 'UP', uptime: null, load: null });
  });

  it('alerts are the open incidents', async () => {
    db.siteMonitor.findMany.mockResolvedValue([{ websiteId: 'w1', problems: ['the home page answered HTTP 503'], incidentStartedAt: new Date(NOW), website: { name: 'Jordan' } }]);
    db.donateLinkHealth.findMany.mockResolvedValue([{ id: 'd1', url: 'https://secure.actblue.com/x', lastReason: 'the page is gone (HTTP 404)', incidentStartedAt: new Date(NOW), website: { name: 'Jordan' } }]);
    const alerts = await monitoringAlerts();
    expect(alerts.map((a) => [a.id, a.level])).toEqual([
      ['site:w1', 'CRITICAL'],
      ['donate:d1', 'WARNING'],
    ]);
    expect(alerts[0].message).toBe('Jordan: the home page answered HTTP 503');
  });
});
