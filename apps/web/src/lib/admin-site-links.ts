import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { checkOrgPolicy } from '@/lib/org-policy';
import { checkSystemPolicy } from '@/lib/system-policy';

/**
 * The admin website page's links: where the site is live, and which release a
 * preview link would show.
 *
 * A site is live when it points at a release (`liveReleaseId`) and its mode is
 * NORMAL. The legacy `Website.domain` column says neither, so it is not used.
 * The address is the primary ACTIVE custom domain when there is one; the
 * platform subdomain (<slug>.<platform>) serves every live site either way.
 *
 * Preview links: issuing one needs the admin claim
 * `system_admin_portal:websites:preview` (RBAC) and the org's policies must not
 * deny `websites:preview` (system policy or a parent org's). As with go-live,
 * an unreadable policy engine refuses: a preview link exposes an unpublished
 * campaign site, so the safe failure is no link.
 */

export const PREVIEW_CLAIM = 'system_admin_portal:websites:preview';

export type LiveState = 'live' | 'maintenance' | 'suspended' | 'archived' | 'not_published';

export interface SiteLinks {
  live: {
    state: LiveState;
    /** The address people should use; null when the site serves nothing. */
    url: string | null;
    /** The platform subdomain, which also serves a live site with a custom domain. */
    platformUrl: string | null;
    releaseId: string | null;
    publishedAt: string | null;
  };
  /** The newest built release that is not live, or null when there is none. */
  preview: {
    releaseId: string;
    createdAt: string;
    verified: boolean;
    approval: string | null;
  } | null;
  previewPolicy: PreviewPolicyDecision;
}

export type PreviewPolicyDecision = { allowed: true } | { allowed: false; reason: string };

function platformDomain(): string {
  return process.env.PLATFORM_DOMAIN || 'campaign-sites.com';
}

export async function previewPolicyDecision(orgId: string): Promise<PreviewPolicyDecision> {
  try {
    const sys = await checkSystemPolicy(orgId, 'websites', 'preview');
    if (!sys.allowed) return { allowed: false, reason: sys.reason ?? 'websites.preview is denied by system policy' };
    const org = await checkOrgPolicy(orgId, 'websites', 'preview');
    if (!org.allowed) return { allowed: false, reason: org.reason ?? 'websites.preview is denied by a parent organization' };
    return { allowed: true };
  } catch (error) {
    logger.error('Preview policy check failed', 'admin', error, { orgId });
    return { allowed: false, reason: 'The policy engine could not be read' };
  }
}

/**
 * The release a preview link shows: the newest READY release built after the
 * live one (one awaiting publish or approval). A READY release older than the
 * live one is stale and is not offered.
 */
export async function previewTarget(site: { id: string; liveRelease: { createdAt: Date } | null }) {
  return prisma.siteRelease.findFirst({
    where: {
      websiteId: site.id,
      status: 'READY',
      ...(site.liveRelease ? { createdAt: { gt: site.liveRelease.createdAt } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, verifiedAt: true, approval: { select: { status: true } } },
  });
}

export async function loadSiteForLinks(websiteId: string) {
  return prisma.website.findUnique({
    where: { id: websiteId },
    select: {
      id: true,
      name: true,
      slug: true,
      mode: true,
      organizationId: true,
      liveReleaseId: true,
      liveRelease: { select: { createdAt: true, publishedAt: true } },
      domains: { where: { status: 'ACTIVE' }, select: { hostname: true, isPrimary: true } },
    },
  });
}

type LinkSite = NonNullable<Awaited<ReturnType<typeof loadSiteForLinks>>>;

export function liveLinks(site: LinkSite): SiteLinks['live'] {
  const platformUrl = `https://${site.slug}.${platformDomain()}`;
  const primary = site.domains.find((d) => d.isPrimary)?.hostname;
  const canonical = primary ? `https://${primary}` : platformUrl;
  const base = { releaseId: site.liveReleaseId, publishedAt: site.liveRelease?.publishedAt?.toISOString() ?? null };

  if (!site.liveReleaseId) return { state: 'not_published', url: null, platformUrl: null, releaseId: null, publishedAt: null };
  switch (site.mode) {
    case 'NORMAL':
      return { state: 'live', url: canonical, platformUrl, ...base };
    case 'MAINTENANCE':
      // Reachable, but showing the maintenance page.
      return { state: 'maintenance', url: canonical, platformUrl, ...base };
    case 'SUSPENDED':
      return { state: 'suspended', url: null, platformUrl: null, ...base };
    default:
      return { state: 'archived', url: null, platformUrl: null, ...base };
  }
}

export async function siteLinks(websiteId: string): Promise<SiteLinks | null> {
  const site = await loadSiteForLinks(websiteId);
  if (!site) return null;
  const [target, previewPolicy] = await Promise.all([previewTarget(site), previewPolicyDecision(site.organizationId)]);
  return {
    live: liveLinks(site),
    preview: target
      ? {
          releaseId: target.id,
          createdAt: target.createdAt.toISOString(),
          verified: target.verifiedAt !== null,
          approval: target.approval?.status ?? null,
        }
      : null,
    previewPolicy,
  };
}
