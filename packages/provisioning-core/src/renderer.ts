import { timingSafeEqual } from 'node:crypto';

/**
 * The web app is the only database client. apps/sites (the renderer) reads
 * live sites through GET /api/render/site and caches the answers with tags.
 * The web app tells it to drop a tag when something changes (publish,
 * unpublish, mode switch). Both directions use RENDERER_SECRET, which is set
 * on both Vercel projects. What it guards is public content, but the secret
 * keeps the origin from being scraped and keeps cache control private.
 */

export function rendererSecret(): string | null {
  const s = process.env.RENDERER_SECRET;
  return s && s.length >= 32 ? s : null;
}

/** Constant-time check of an `Authorization: Bearer …` header. */
export function hasRendererAuth(header: string | null): boolean {
  const secret = rendererSecret();
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Cache tags the renderer puts on what it fetched. Keep in step with apps/sites/src/lib/site-data.ts. */
export function siteCacheTags(site: { slug: string; hostnames?: string[] }): string[] {
  return [`site-slug:${site.slug}`, ...(site.hostnames ?? []).map((h) => `site-host:${h.toLowerCase()}`)];
}

/**
 * PW-218: the tag on one live feed of one site (apps/sites/src/lib/site-data.ts
 * puts it on what it fetched from /api/render/live). Dropping it refreshes
 * only that feed's sections, with no publish.
 */
export function liveFeedTag(websiteId: string, feed: string): string {
  return `live:${websiteId}:${feed}`;
}

async function postRevalidate(tags: string[], immediate: boolean): Promise<boolean> {
  const origin = process.env.RENDERER_ORIGIN;
  const secret = rendererSecret();
  if (!origin || !secret) return false;
  try {
    const res = await fetch(new URL('/.well-known/campaign-sites/revalidate', origin), {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({ tags, immediate }),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Drop the renderer's cached copy of a site. `immediate` makes the next request
 * wait for fresh data (use it for takedowns). Otherwise stale content is served
 * once while the fresh copy loads. Returns false when the renderer could not be
 * reached; callers should log that and not fail the user action.
 */
export async function revalidateSite(
  site: { slug: string; hostnames?: string[] },
  opts: { immediate?: boolean } = {},
): Promise<boolean> {
  return postRevalidate(siteCacheTags(site), Boolean(opts.immediate));
}

/**
 * Drop one live feed of one site, e.g. after staff approve or hide an entry.
 * Hiding something should pass `immediate` so the next visitor never sees it.
 * Returns false when the renderer could not be reached (log it; do not fail).
 */
export async function revalidateLiveFeed(websiteId: string, feed: string, opts: { immediate?: boolean } = {}): Promise<boolean> {
  return postRevalidate([liveFeedTag(websiteId, feed)], Boolean(opts.immediate));
}

/**
 * ADD-14: what the deployed renderer can draw, from its capabilities endpoint
 * (component keys as site-spec's specComponents names them). Cached briefly,
 * per instance. null when the renderer is not configured or did not answer.
 */
let capabilityCache: { at: number; build: string; keys: Set<string> } | null = null;
/** ADD-21: the renderer's last refusal to say what it draws (404: from before ADD-14; 401: another secret). */
let capabilityRefusal: number | null = null;

/** The HTTP status of the renderer's last refusal of the capabilities request, or null (it answered, or could not be reached). */
export function rendererCapabilityRefusal(): number | null {
  return capabilityRefusal;
}
const CAPABILITY_TTL_MS = 60_000;

export async function rendererCapabilities(now = Date.now()): Promise<{ build: string; keys: Set<string> } | null> {
  if (capabilityCache && now - capabilityCache.at < CAPABILITY_TTL_MS) return capabilityCache;
  const origin = process.env.RENDERER_ORIGIN;
  const secret = rendererSecret();
  if (!origin || !secret) return null;
  try {
    const res = await fetch(new URL('/.well-known/campaign-sites/capabilities', origin), {
      headers: { authorization: `Bearer ${secret}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    capabilityRefusal = res.ok ? null : res.status;
    if (!res.ok) {
      // 404: a renderer from before ADD-14 (e.g. rolled back); 401: RENDERER_SECRET differs.
      // Not a refusal (see rendererHasComponents), but never silent.
      console.error(`[renderer] capabilities answered ${res.status}; components are not being checked before publish`);
      return null;
    }
    const body = (await res.json()) as { build?: unknown; components?: unknown };
    if (!Array.isArray(body.components)) {
      console.error('[renderer] capabilities answer has no components; components are not being checked before publish');
      return null;
    }
    capabilityCache = { at: now, build: typeof body.build === 'string' ? body.build : 'unknown', keys: new Set(body.components.filter((k): k is string => typeof k === 'string')) };
    return capabilityCache;
  } catch (error) {
    console.warn(`[renderer] capabilities could not be fetched (${error instanceof Error ? error.message : String(error)}); components are not being checked`);
    return null;
  }
}

/** For tests: forget the cached capabilities. */
export function clearRendererCapabilities(): void {
  capabilityCache = null;
  capabilityRefusal = null;
}

export type RendererCheck = { ok: true; checked: boolean } | { ok: false; missing: string[]; reason: string };

/**
 * Whether the deployed renderer draws every one of `keys`. A renderer that
 * cannot be asked is not a refusal (`checked: false`): its being down is not
 * a reason to stop publishing, and it would not serve the site either. Only
 * an answer that lacks a key refuses.
 */
export async function rendererHasComponents(keys: readonly string[]): Promise<RendererCheck> {
  if (!keys.length) return { ok: true, checked: false };
  const caps = await rendererCapabilities();
  if (!caps) return { ok: true, checked: false };
  const missing = keys.filter((k) => !caps.keys.has(k));
  if (!missing.length) return { ok: true, checked: true };
  return {
    ok: false,
    missing,
    reason: `The deployed site renderer (${caps.build.slice(0, 12)}) cannot draw ${missing.join(', ')} yet. Deploy the renderer that has ${missing.length === 1 ? 'it' : 'them'} first.`,
  };
}
