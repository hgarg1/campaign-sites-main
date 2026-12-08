/**
 * @jest-environment node
 *
 * SEO-46: the site monitor checks what search engines see, and holds sites in
 * other modes to the status SEO-42 gives them.
 */
jest.mock('@/lib/database', () => ({ prisma: {} }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ purgeSite: jest.fn() }));

import { canonicalHostOf, expectedStatus, isNoindex, probeSite, type Expectation } from '@/lib/site-monitor';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const HOST = 'jordan.campaign-sites.com';
const home = ({ canonical = HOST, robots = '' } = {}) =>
  `<html><head><meta name="cs-release" content="rel_live"/>${robots ? `<meta name="robots" content="${robots}"/>` : ''}<link rel="canonical" href="https://${canonical}/"/></head><body>Paid for by Jordan</body></html>`;

type Answer = { status?: number; body?: string; headers?: Record<string, string> };
function site(routes: Record<string, Answer>) {
  const calls: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push(url);
    expect(init?.redirect).toBe('manual');
    const a = routes[new URL(url).pathname] ?? { status: 404 };
    return new Response(a.body ?? '', { status: a.status ?? 200, headers: a.headers });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}
const healthy = { '/': { body: home() }, '/robots.txt': { body: 'User-agent: *\nAllow: /\nDisallow: /thanks$\n' }, '/sitemap.xml': { body: '<urlset/>' } };
const expectLive = (over: Partial<Expectation> = {}): Expectation => ({
  releaseId: 'rel_live',
  paidForBy: 'Paid for by Jordan',
  markerSeen: true,
  mode: 'NORMAL',
  search: { canonicalHost: HOST, testSite: false },
  ...over,
});
const deps = (fetchFn: typeof fetch) => ({ fetchFn, clock: () => NOW, tlsExpiry: async () => null });

describe('a live site', () => {
  it('passes when the page, robots.txt and the sitemap are right', async () => {
    const { fetchFn, calls } = site(healthy);
    const r = await probeSite(HOST, expectLive(), deps(fetchFn));
    expect(r.problems).toEqual([]);
    expect(calls.map((c) => new URL(c).pathname)).toEqual(['/', '/robots.txt', '/sitemap.xml']);
  });

  it.each([
    ['a noindex', { '/': { body: home({ robots: 'noindex, nofollow' }) } }, 'tells search engines not to index it'],
    ['a noindex header', { '/': { body: home(), headers: { 'x-robots-tag': 'noindex' } } }, 'tells search engines not to index it'],
    ['a canonical on another host', { '/': { body: home({ canonical: 'jordanforcouncil.com' }) } }, 'canonical address is on jordanforcouncil.com'],
    ['a redirect', { '/': { status: 307, headers: { location: 'https://campaign-sites.com/no-site' } } }, 'the home page redirects (HTTP 307 to https://campaign-sites.com/no-site)'],
    ['robots.txt that blocks everything', { '/robots.txt': { body: 'User-agent: *\nDisallow: /\n' } }, 'robots.txt blocks search engines'],
    ['no sitemap', { '/sitemap.xml': { status: 404 } }, 'sitemap.xml answered HTTP 404'],
  ])('flags %s', async (_l, routes, problem) => {
    const { fetchFn } = site({ ...healthy, ...routes });
    const r = await probeSite(HOST, expectLive(), deps(fetchFn));
    expect(r.ok).toBe(false);
    expect(r.problems.join('; ')).toContain(problem);
  });
});

describe('a test site', () => {
  it('must be noindex, and is not asked for a sitemap', async () => {
    const plain = site(healthy);
    const r = await probeSite(HOST, expectLive({ search: { canonicalHost: HOST, testSite: true } }), deps(plain.fetchFn));
    expect(r.problems).toEqual(['this test site is not marked noindex, so search engines may list it']);
    const marked = site({ '/': { body: home({ robots: 'noindex, nofollow' }) } });
    expect((await probeSite(HOST, expectLive({ search: { canonicalHost: HOST, testSite: true } }), deps(marked.fetchFn))).ok).toBe(true);
    expect(marked.calls).toHaveLength(1);
  });
});

describe('sites in other modes (SEO-42)', () => {
  it('expects 503 in maintenance and for 14 days of suspension, then 404', () => {
    expect(expectedStatus({ mode: 'NORMAL' }, NOW)).toBe(200);
    expect(expectedStatus({ mode: 'MAINTENANCE' }, NOW)).toBe(503);
    expect(expectedStatus({ mode: 'SUSPENDED', modeSince: NOW - 2 * 86_400_000 }, NOW)).toBe(503);
    expect(expectedStatus({ mode: 'SUSPENDED', modeSince: NOW - 15 * 86_400_000 }, NOW)).toBe(404);
  });

  it('a site in maintenance passes on a 503 with Retry-After, and fails on a 200', async () => {
    const down = site({ '/': { status: 503, headers: { 'retry-after': '3600' } } });
    expect((await probeSite(HOST, expectLive({ mode: 'MAINTENANCE' }), deps(down.fetchFn))).problems).toEqual([]);
    const up = site(healthy);
    expect((await probeSite(HOST, expectLive({ mode: 'MAINTENANCE' }), deps(up.fetchFn))).problems).toEqual(['the home page answered HTTP 200, not the 503 a site in maintenance should']);
    const noRetry = site({ '/': { status: 503 } });
    expect((await probeSite(HOST, expectLive({ mode: 'MAINTENANCE' }), deps(noRetry.fetchFn))).problems.join()).toMatch(/Retry-After/);
  });
});

describe('the page readers', () => {
  it('read noindex and canonical in any attribute order', () => {
    expect(isNoindex('<meta content="noindex" name="robots">', new Headers())).toBe(true);
    expect(isNoindex('<meta name="description" content="noindex is a word">', new Headers())).toBe(false);
    expect(canonicalHostOf('<link href="https://a.example/x" rel="canonical">')).toBe('a.example');
    expect(canonicalHostOf('<link rel="stylesheet" href="https://b.example/">')).toBeNull();
  });
});
