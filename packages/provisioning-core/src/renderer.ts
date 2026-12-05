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
 * Drop the renderer's cached copy of a site. `immediate` makes the next request
 * wait for fresh data (use it for takedowns). Otherwise stale content is served
 * once while the fresh copy loads. Returns false when the renderer could not be
 * reached; callers should log that and not fail the user action.
 */
export async function revalidateSite(
  site: { slug: string; hostnames?: string[] },
  opts: { immediate?: boolean } = {},
): Promise<boolean> {
  const origin = process.env.RENDERER_ORIGIN;
  const secret = rendererSecret();
  if (!origin || !secret) return false;
  try {
    const res = await fetch(new URL('/.well-known/campaign-sites/revalidate', origin), {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({ tags: siteCacheTags(site), immediate: Boolean(opts.immediate) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
