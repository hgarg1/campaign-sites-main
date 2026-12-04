import type { SiteSpec } from '@campaignsites/site-spec';

/**
 * The renderer never talks to the database. It asks the web app
 * (GET /api/render/site) and caches each answer in the Next.js data cache under
 * a tag; the web app drops the tag on publish, unpublish or a mode change. A
 * warm cache means no request leaves the renderer. Tags must match
 * apps/web/src/lib/renderer.ts (siteCacheTags).
 */

export type SiteMode = 'NORMAL' | 'MAINTENANCE' | 'SUSPENDED' | 'ARCHIVED';

export type LiveSite =
  | { found: false }
  | {
      found: true;
      websiteId: string;
      slug: string;
      mode: SiteMode;
      primaryHost: string | null;
      hostnames: string[];
      release: { id: string; spec: SiteSpec; createdAt: string } | null;
    };

export const slugTag = (slug: string) => `site-slug:${slug}`;
export const hostTag = (host: string) => `site-host:${host.toLowerCase()}`;

function webOrigin(): string {
  return process.env.WEB_ORIGIN || 'https://campaign-sites.harshit-garg.com';
}

async function fetchSite(query: string, tag: string): Promise<LiveSite> {
  const secret = process.env.RENDERER_SECRET;
  if (!secret) throw new Error('RENDERER_SECRET is not set');
  const res = await fetch(`${webOrigin()}/api/render/site?${query}`, {
    headers: { authorization: `Bearer ${secret}` },
    cache: 'force-cache',
    next: { tags: [tag] },
  });
  // Errors are thrown, not cached as "not found": a web-app outage must not
  // turn into 404s. Next keeps serving the last good copy where it has one.
  if (!res.ok) throw new Error(`Site lookup failed: ${res.status}`);
  return (await res.json()) as LiveSite;
}

export function getSiteBySlug(slug: string): Promise<LiveSite> {
  return fetchSite(`slug=${encodeURIComponent(slug)}`, slugTag(slug));
}

export function getSiteByHost(host: string): Promise<LiveSite> {
  return fetchSite(`host=${encodeURIComponent(host)}`, hostTag(host));
}
