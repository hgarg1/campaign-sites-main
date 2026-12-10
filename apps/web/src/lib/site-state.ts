import { prisma } from '@/lib/database';
import { serves, servingWhere } from '@/lib/domains/serving';
import { platformSiteHost } from '@/lib/site-address';

/**
 * SEO-42: what an address of a campaign site should tell search engines, for
 * the renderer's proxy (GET /api/render/state). The renderer turns it into a
 * status before any cached page is served (apps/sites/src/lib/site-state.ts):
 *
 *   live         the page, as cached
 *   maintenance  503 with Retry-After
 *   suspended    503 for 14 days from `since`, then 404
 *   archived     the page (SEO-8 keeps archived sites readable)
 *   gone         410: this address served a live site that is no longer there
 *   redirect     308 to `to` (a renamed slug or a moved domain, SEO-43/45; and,
 *                for a live site with a custom domain, every other host of it
 *                and its <slug> subdomain, so there is one canonical copy; and
 *                a domain the site removed, during its 180-day hold, to the
 *                main address, custom or <slug>)
 *   none         404: nothing was ever here
 *
 * Keep the shape in step with apps/sites/src/lib/site-state.ts.
 */
export type SiteState =
  | { state: 'live' }
  | { state: 'maintenance' }
  | { state: 'suspended'; since: string | null }
  | { state: 'archived' }
  | { state: 'gone' }
  | { state: 'redirect'; to: string }
  | { state: 'none' };

export const tombstoneKey = (target: { slug: string } | { host: string }) =>
  'slug' in target ? `slug:${target.slug}` : `host:${target.host.toLowerCase()}`;

/** A slug or a hostname (already validated) to its state. */
export async function siteState(target: { slug: string } | { host: string }): Promise<SiteState> {
  let websiteId: string | null = null;
  let retired = false;
  if ('slug' in target) {
    websiteId = (await prisma.website.findUnique({ where: { slug: target.slug }, select: { id: true } }))?.id ?? null;
  } else {
    const domain = await prisma.siteDomain.findUnique({ where: { hostname: target.host }, select: { websiteId: true, status: true, misconfiguredAt: true } });
    retired = domain?.status === 'RETIRED';
    websiteId = domain && (serves(domain) || retired) ? domain.websiteId : null;
  }

  if (websiteId) {
    const site = await prisma.website.findUnique({
      where: { id: websiteId },
      select: {
        id: true,
        slug: true,
        mode: true,
        modeChangedAt: true,
        liveReleaseId: true,
        domains: { where: { AND: [servingWhere(), { isPrimary: true }] }, select: { hostname: true }, take: 1 },
      },
    });
    // SEO-45: one canonical copy. Other hosts and the subdomain of a readable site send people there.
    const primary = site?.domains[0]?.hostname;
    const elsewhere = primary && ('slug' in target || target.host !== primary);
    const readable = Boolean(site?.liveReleaseId) && (site?.mode === 'NORMAL' || site?.mode === 'ARCHIVED');
    if (readable && retired) return { state: 'redirect', to: primary ?? platformSiteHost(site!.slug) };
    if (readable && elsewhere) return { state: 'redirect', to: primary };
    if (site) {
      if (!site.liveReleaseId) {
        // Unpublished: gone if it was ever live here, else never anything.
        const wasLive = await prisma.siteRelease.count({ where: { websiteId: site.id, status: 'SUPERSEDED' } });
        return wasLive > 0 ? { state: 'gone' } : { state: 'none' };
      }
      switch (site.mode) {
        case 'NORMAL':
          return { state: 'live' };
        case 'MAINTENANCE':
          return { state: 'maintenance' };
        case 'SUSPENDED':
          return { state: 'suspended', since: site.modeChangedAt?.toISOString() ?? null };
        case 'ARCHIVED':
          return { state: 'archived' };
      }
    }
  }

  const tomb = await prisma.siteTombstone.findUnique({ where: { key: tombstoneKey(target) }, select: { redirectTo: true } });
  if (!tomb) return { state: 'none' };
  return tomb.redirectTo ? { state: 'redirect', to: tomb.redirectTo } : { state: 'gone' };
}
