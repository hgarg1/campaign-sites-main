import { LIVE_FEEDS, pageLiveFeeds, type LiveData, type LiveFeed, type LiveFeedDef, type Page, type SiteSpec } from '@campaignsites/site-spec';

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
      /** PW-415: built to test the platform; every page says so and nothing is indexed. */
      testSite?: boolean;
      release: { id: string; spec: SiteSpec; createdAt: string } | null;
      /**
       * SEO-47: staff have not yet confirmed that the candidate and office are
       * real, so the site stays out of search (noindex, no sitemap) until they do.
       */
      identityPending?: boolean;
      /** SEO-15: the campaign's own search-engine verification codes, for the home page. */
      verification?: { google: string | null; bing: string | null };
      /** SEO-27: a "Site by CampaignSites" link in the footer, which the campaign chose. */
      footerCredit?: boolean;
      /** SEO-44: renamed pages, old slug to new slug. */
      redirects?: Record<string, string>;
    };

export const slugTag = (slug: string) => `site-slug:${slug}`;
export const hostTag = (host: string) => `site-host:${host.toLowerCase()}`;
/** PW-218: one live feed of one site. Must match provisioning-core `liveFeedTag`. */
export const liveTag = (websiteId: string, feed: string) => `live:${websiteId}:${feed}`;

function webOrigin(): string {
  return process.env.WEB_ORIGIN || 'https://campaign-sites.com';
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

export type ReleasePreview =
  | { found: false }
  | { found: true; release: { id: string; spec: SiteSpec; createdAt: string }; slug: string; websiteId: string; testSite?: boolean };

/**
 * A release by id, for previews (PW-109). Releases are immutable, so the answer
 * is cached for good under its own tag. Only reached through the proxy's
 * signed-token gate.
 */
export async function getReleaseForPreview(releaseId: string): Promise<ReleasePreview> {
  const secret = process.env.RENDERER_SECRET;
  if (!secret) throw new Error('RENDERER_SECRET is not set');
  const res = await fetch(`${webOrigin()}/api/render/release?id=${encodeURIComponent(releaseId)}`, {
    headers: { authorization: `Bearer ${secret}` },
    cache: 'force-cache',
    next: { tags: [`release:${releaseId}`] },
  });
  if (!res.ok) throw new Error(`Release lookup failed: ${res.status}`);
  return (await res.json()) as ReleasePreview;
}

/**
 * PW-218: one live feed for a page, from GET /api/render/live, cached under
 * the site's feed tag (staff actions drop it). A live site is asked for by
 * slug, a preview by release id. A feed that cannot be loaded is left out
 * rather than failing the page: its section shows its empty state, and the
 * next render tries again.
 */
const maxAgeOf = (feed: LiveFeed): number | undefined => (LIVE_FEEDS as Record<string, LiveFeedDef | undefined>)[feed]?.maxAgeSeconds;
const cachePolicy = (feed: LiveFeed): { cache?: RequestCache } => (maxAgeOf(feed) ? {} : { cache: 'force-cache' });
const revalidateAfter = (feed: LiveFeed): { revalidate?: number } => {
  const s = maxAgeOf(feed);
  return s ? { revalidate: s } : {};
};

export async function getLiveFeed(source: { slug: string } | { release: string }, websiteId: string, feed: LiveFeed): Promise<unknown> {
  const secret = process.env.RENDERER_SECRET;
  if (!secret) return undefined;
  const by = 'slug' in source ? `slug=${encodeURIComponent(source.slug)}` : `release=${encodeURIComponent(source.release)}`;
  try {
    const res = await fetch(`${webOrigin()}/api/render/live?feed=${encodeURIComponent(feed)}&${by}`, {
      headers: { authorization: `Bearer ${secret}` },
      // PW-220: count feeds go stale on a timer (a visitor's signature must not
      // purge the page); the rest change only when staff act and drop the tag.
      ...cachePolicy(feed),
      next: { tags: [liveTag(websiteId, feed)], ...revalidateAfter(feed) },
    });
    if (!res.ok) {
      console.warn(`Live feed ${feed} for ${websiteId}: HTTP ${res.status}`);
      return undefined;
    }
    return ((await res.json()) as { data?: unknown }).data;
  } catch (error) {
    console.warn(`Live feed ${feed} for ${websiteId} failed`, error);
    return undefined;
  }
}

/** Every live feed a page's sections read, loaded in parallel. */
export async function getPageLive(page: Pick<Page, 'sections'>, source: { slug: string } | { release: string }, websiteId: string): Promise<LiveData> {
  const feeds = pageLiveFeeds(page);
  if (feeds.length === 0) return {};
  const data = await Promise.all(feeds.map((f) => getLiveFeed(source, websiteId, f)));
  const live: Record<string, unknown> = {};
  feeds.forEach((f, i) => {
    if (data[i] !== undefined) live[f] = data[i];
  });
  return live as LiveData;
}
