import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { issuePreviewToken, previewUrl } from '@/lib/preview-token';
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

import { platformSiteHost } from '@/lib/site-address';

/** The reason given when the policies couldn't be read (the app says so in its own words). */
export const POLICY_UNREADABLE = 'The policy engine could not be read';

export async function previewPolicyDecision(orgId: string): Promise<PreviewPolicyDecision> {
  try {
    const sys = await checkSystemPolicy(orgId, 'websites', 'preview');
    if (!sys.allowed) return { allowed: false, reason: sys.reason ?? 'websites.preview is denied by system policy' };
    const org = await checkOrgPolicy(orgId, 'websites', 'preview');
    if (!org.allowed) return { allowed: false, reason: org.reason ?? 'websites.preview is denied by a parent organization' };
    return { allowed: true };
  } catch (error) {
    logger.error('Preview policy check failed', 'admin', error, { orgId });
    return { allowed: false, reason: POLICY_UNREADABLE };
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
  const platformUrl = `https://${platformSiteHost(site.slug)}`;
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

export const MAX_PREVIEW_JUSTIFICATION = 500;

export type PreviewIssue =
  | { ok: true; url: string; expiresAt: string; releaseId: string }
  | { ok: false; status: 403 | 404 | 409 | 503; error: string };

/**
 * A fresh preview link to the site's newest unpublished release (PW-109 token,
 * two hours), for an admin who holds PREVIEW_CLAIM (the caller checks it). The
 * org's policies are checked here; every outcome but "nothing to preview" is
 * audited with the reason, and the token itself is never logged. `changes`
 * adds to the audit's (the app's channel and device). The web's route and the
 * app's (MOB-37) both issue through this.
 */
export async function issueAdminPreviewLink(input: {
  websiteId: string;
  actorId: string;
  justification: string;
  changes?: Record<string, unknown>;
}): Promise<PreviewIssue> {
  const site = await loadSiteForLinks(input.websiteId);
  if (!site) return { ok: false, status: 404, error: 'Website not found' };

  const audit = (status: 'success' | 'failure', extra: { errorMessage?: string; releaseId?: string; expiresAt?: string }) =>
    logSystemAdminAction({
      action: status === 'success' ? 'WEBSITE_PREVIEW_LINK_ISSUED' : 'WEBSITE_PREVIEW_LINK_DENIED',
      resourceType: 'Website',
      resourceId: site.id,
      resourceName: site.name,
      performedBy: input.actorId,
      justification: input.justification,
      status,
      errorMessage: extra.errorMessage,
      changes:
        extra.releaseId || input.changes
          ? { ...(input.changes ?? {}), ...(extra.releaseId ? { releaseId: extra.releaseId, expiresAt: extra.expiresAt } : {}) }
          : undefined,
    });

  const policy = await previewPolicyDecision(site.organizationId);
  if (!policy.allowed) {
    await audit('failure', { errorMessage: policy.reason });
    return { ok: false, status: 403, error: policy.reason };
  }

  const target = await previewTarget(site);
  if (!target) return { ok: false, status: 409, error: 'There is no unpublished release to preview' };

  let issued: { token: string; expiresAt: Date };
  try {
    issued = issuePreviewToken(target.id);
  } catch {
    await audit('failure', { errorMessage: 'Preview signing is not configured', releaseId: target.id });
    return { ok: false, status: 503, error: 'Previews are not available right now' };
  }

  const expiresAt = issued.expiresAt.toISOString();
  await audit('success', { releaseId: target.id, expiresAt });
  return { ok: true, url: previewUrl(target.id, issued.token), expiresAt, releaseId: target.id };
}
