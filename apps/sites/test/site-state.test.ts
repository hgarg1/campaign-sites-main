/**
 * SEO-42: an address answers what is true of it, before any cached page:
 * 503 while a site is in maintenance or newly suspended, 404 after a long
 * suspension, 410 once a live site is taken down, 308 when it moved. A lookup
 * that fails never takes a site down.
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSiteStateCache, getSiteState, statusFor, SUSPENSION_GRACE_MS, type SiteState } from '../src/lib/site-state';
import { proxy } from '../src/proxy';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86400_000).toISOString();

describe('statusFor', () => {
  it.each<[SiteState | null, unknown]>([
    [{ state: 'live' }, { kind: 'pass' }],
    [{ state: 'archived' }, { kind: 'pass' }],
    [null, { kind: 'pass' }],
    [{ state: 'maintenance' }, { kind: 'status', status: 503, page: 'maintenance', retryAfter: 3600 }],
    [{ state: 'suspended', since: daysAgo(2) }, { kind: 'status', status: 503, page: 'unavailable', retryAfter: 86400 }],
    [{ state: 'suspended', since: null }, { kind: 'status', status: 503, page: 'unavailable', retryAfter: 86400 }],
    [{ state: 'suspended', since: daysAgo(15) }, { kind: 'status', status: 404, page: 'unavailable' }],
    [{ state: 'gone' }, { kind: 'status', status: 410, page: 'gone' }],
    [{ state: 'redirect', to: 'jordan2.campaign-sites.com' }, { kind: 'redirect', to: 'jordan2.campaign-sites.com' }],
    [{ state: 'redirect', to: 'evil.com/x?y' }, { kind: 'pass' }],
    [{ state: 'none' }, { kind: 'status', status: 404, page: 'none' }],
  ])('%j → %j', (state, decision) => {
    expect(statusFor(state, NOW)).toEqual(decision);
  });

  it('switches from 503 to 404 exactly at the end of the grace period', () => {
    const at = (ms: number) => statusFor({ state: 'suspended', since: new Date(NOW - ms).toISOString() }, NOW);
    expect(at(SUSPENSION_GRACE_MS - 1)).toMatchObject({ status: 503 });
    expect(at(SUSPENSION_GRACE_MS)).toMatchObject({ status: 404 });
  });
});

describe('the state cache', () => {
  beforeEach(() => clearSiteStateCache());

  it('asks once a minute, then serves the stale answer while it refreshes', async () => {
    const fetcher = vi.fn().mockResolvedValue({ state: 'live' });
    const t = { slug: 'jordan' };
    expect(await getSiteState(t, { now: 0, fetcher })).toEqual({ state: 'live' });
    expect(await getSiteState(t, { now: 30_000, fetcher })).toEqual({ state: 'live' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValue({ state: 'maintenance' });
    const background = vi.fn();
    // Real time has not moved, so pass a "now" past the fresh window.
    expect(await getSiteState(t, { now: Date.now() + 120_000, fetcher, background })).toEqual({ state: 'live' });
    expect(background).toHaveBeenCalledTimes(1);
    await background.mock.calls[0][0];
    expect(await getSiteState(t, { fetcher })).toEqual({ state: 'maintenance' });
  });

  it('keeps the last good answer when the web app is down', async () => {
    const t = { host: 'jordanforcouncil.com' };
    await getSiteState(t, { fetcher: vi.fn().mockResolvedValue({ state: 'live' }) });
    const down = vi.fn().mockRejectedValue(new Error('down'));
    const background = vi.fn();
    expect(await getSiteState(t, { now: Date.now() + 120_000, fetcher: down, background })).toEqual({ state: 'live' });
    await background.mock.calls[0][0];
    expect(await getSiteState(t, { fetcher: down })).toEqual({ state: 'live' });
  });

  it('answers "unknown" (serve the page) when it never had an answer', async () => {
    expect(await getSiteState({ slug: 'new' }, { fetcher: vi.fn().mockRejectedValue(new Error('down')) })).toBeNull();
  });
});

describe('the proxy', () => {
  const at = (host: string, path = '/') => proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));
  const answer = (state: SiteState) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(state), { status: 200, headers: { 'content-type': 'application/json' } })));
  const rewrittenTo = (res: Response) => new URL(res.headers.get('x-middleware-rewrite') ?? 'https://x/').pathname;

  beforeEach(() => {
    clearSiteStateCache();
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RENDERER_SECRET', 'test-secret');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('answers 503 with Retry-After and no noindex during maintenance', async () => {
    answer({ state: 'maintenance' });
    const res = await at('jordan.campaign-sites.com', '/issues');
    expect([res.status, rewrittenTo(res), res.headers.get('retry-after'), res.headers.get('x-robots-tag')]).toEqual([503, '/site-status/maintenance', '3600', null]);
  });

  it('answers 410, noindex, once a live site is taken down', async () => {
    answer({ state: 'gone' });
    const res = await at('jordanforcouncil.com', '/about');
    expect([res.status, rewrittenTo(res), res.headers.get('x-robots-tag')]).toEqual([410, '/site-status/gone', 'noindex, nofollow']);
  });

  it('sends a platform subdomain with nothing on it straight to the 404 page, with no redirect first', async () => {
    answer({ state: 'none' });
    const res = await at('nobody.campaign-sites.com');
    expect([res.status, rewrittenTo(res)]).toEqual([404, '/no-site']);
  });

  it('redirects a moved address permanently, keeping the path', async () => {
    answer({ state: 'redirect', to: 'jordan-ruiz.campaign-sites.com' });
    const res = await at('jordan.campaign-sites.com', '/issues?x=1');
    expect([res.status, res.headers.get('location')]).toEqual([308, 'https://jordan-ruiz.campaign-sites.com/issues?x=1']);
  });

  it('serves a live site as before', async () => {
    answer({ state: 'live' });
    const res = await at('jordan.campaign-sites.com', '/issues');
    expect([res.status, rewrittenTo(res)]).toEqual([200, '/site/jordan/issues']);
  });
});
