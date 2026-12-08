/**
 * SEO-42: the status an address answers before any cached page is served.
 *
 * A cached page cannot change its own status, and a page that says "back
 * soon" at 200 with noindex tells search engines to drop the site. So the
 * proxy asks the web app what the address is (GET /api/render/state, see
 * apps/web/src/lib/site-state.ts) and answers:
 *
 *   live, archived     the page, as cached
 *   maintenance        503, Retry-After an hour
 *   suspended          503, Retry-After a day, for 14 days; then 404
 *   gone               410 (it was live here once)
 *   redirect           308 to the new address, path and query kept
 *   none               404
 *   lookup failed      the page, as cached (never a guess that drops a site)
 *
 * Answers are kept per instance for a minute, and served stale for up to ten
 * while a fresh one loads, so a live site costs one small request a minute.
 */

export type SiteState =
  | { state: 'live' }
  | { state: 'maintenance' }
  | { state: 'suspended'; since: string | null }
  | { state: 'archived' }
  | { state: 'gone' }
  | { state: 'redirect'; to: string }
  | { state: 'none' };

export type StatusPage = 'maintenance' | 'unavailable' | 'gone' | 'none';

export type Decision =
  | { kind: 'pass' }
  | { kind: 'status'; status: 503 | 404 | 410; page: StatusPage; retryAfter?: number }
  | { kind: 'redirect'; to: string };

export const SUSPENSION_GRACE_MS = 14 * 24 * 3600 * 1000;
export const MAINTENANCE_RETRY_S = 3600;
export const SUSPENDED_RETRY_S = 86400;

export function statusFor(s: SiteState | null, now = Date.now()): Decision {
  if (!s) return { kind: 'pass' };
  switch (s.state) {
    case 'live':
    case 'archived':
      return { kind: 'pass' };
    case 'maintenance':
      return { kind: 'status', status: 503, page: 'maintenance', retryAfter: MAINTENANCE_RETRY_S };
    case 'suspended': {
      const since = s.since ? Date.parse(s.since) : NaN;
      if (Number.isFinite(since) && now - since >= SUSPENSION_GRACE_MS) return { kind: 'status', status: 404, page: 'unavailable' };
      return { kind: 'status', status: 503, page: 'unavailable', retryAfter: SUSPENDED_RETRY_S };
    }
    case 'gone':
      return { kind: 'status', status: 410, page: 'gone' };
    case 'redirect':
      return /^[a-z0-9.-]+$/.test(s.to) ? { kind: 'redirect', to: s.to } : { kind: 'pass' };
    case 'none':
      return { kind: 'status', status: 404, page: 'none' };
    default:
      return { kind: 'pass' };
  }
}

/** Is the site's content still meant to be in search (robots.txt keeps naming its sitemap)? */
export function keepsIndexing(d: Decision): boolean {
  return d.kind === 'pass' || (d.kind === 'status' && d.status === 503);
}

const FRESH_MS = 60_000;
const STALE_MS = 10 * 60_000;
const FAILED_MS = 15_000;
const MAX_ENTRIES = 5000;

type Entry = { value: SiteState | null; at: number; ok: boolean; loading?: Promise<SiteState | null> };
const cache = new Map<string, Entry>();

export type StateTarget = { slug: string } | { host: string };
const keyOf = (t: StateTarget) => ('slug' in t ? `slug:${t.slug}` : `host:${t.host}`);

async function fetchState(t: StateTarget): Promise<SiteState | null> {
  const secret = process.env.RENDERER_SECRET;
  if (!secret) return null;
  const origin = process.env.WEB_ORIGIN || 'https://campaign-sites.com';
  const q = 'slug' in t ? `slug=${encodeURIComponent(t.slug)}` : `host=${encodeURIComponent(t.host)}`;
  const res = await fetch(`${origin}/api/render/state?${q}`, {
    headers: { authorization: `Bearer ${secret}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) throw new Error(`state ${res.status}`);
  const body = (await res.json()) as SiteState;
  return body && typeof body.state === 'string' ? body : null;
}

function load(key: string, t: StateTarget, fetcher: typeof fetchState): Promise<SiteState | null> {
  const prior = cache.get(key);
  if (prior?.loading) return prior.loading;
  const loading = fetcher(t)
    .then((value) => {
      cache.set(key, { value, at: Date.now(), ok: value !== null });
      return value;
    })
    .catch(() => {
      // Keep serving a good answer we already had, and try again in 15 seconds;
      // with none, remember the failure for 15 seconds (the page is then served as cached).
      const now = Date.now();
      if (prior?.ok) {
        cache.set(key, { value: prior.value, at: now - FRESH_MS + FAILED_MS, ok: true });
        return prior.value;
      }
      cache.set(key, { value: null, at: now, ok: false });
      return null;
    });
  cache.set(key, { ...(prior ?? { value: null, at: 0, ok: false }), loading });
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  return loading;
}

/**
 * The state of an address, from this instance's cache when it can. A stale
 * answer is returned at once while `background` carries the refresh.
 */
export async function getSiteState(
  t: StateTarget,
  opts: { now?: number; background?: (p: Promise<unknown>) => void; fetcher?: typeof fetchState } = {},
): Promise<SiteState | null> {
  const now = opts.now ?? Date.now();
  const key = keyOf(t);
  const hit = cache.get(key);
  const fetcher = opts.fetcher ?? fetchState;
  if (hit) {
    const age = now - hit.at;
    if (hit.ok && age < FRESH_MS) return hit.value;
    if (!hit.ok && !hit.loading && age < FAILED_MS) return null;
    if (hit.ok && age < STALE_MS) {
      const p = load(key, t, fetcher);
      opts.background?.(p);
      return hit.value;
    }
  }
  return load(key, t, fetcher);
}

/** Tests only. */
export function clearSiteStateCache(): void {
  cache.clear();
}
