import { verificationBlocks } from './verification';
import type { SiteRelease, Website } from '@campaignsites/database';
import { prisma } from '@campaignsites/database';
import { purgeSite } from './site-purge';
import { notifyIndexNow } from './indexnow';
import { createRelease, upgradeStoredSpec } from './site-release';
import { auditForPublish } from './publish-audit';
import { findPlaceholders, seoFindings, type SiteSpec, type SpecIssue } from '@campaignsites/site-spec';

/**
 * PW-108: publish, unpublish and rollback are pointer moves over immutable
 * releases. Nothing is rebuilt: the renderer is told to drop its cached copy
 * and fetches the newly pointed-at release on the next request.
 *
 * Each move is conditional on the pointer still being what the caller read
 * (`liveReleaseId` in the WHERE clause), so two concurrent publishes cannot
 * both win and leave the release statuses disagreeing with the pointer.
 */

type SiteRef = Pick<Website, 'id' | 'slug' | 'organizationId' | 'liveReleaseId'>;

export type PointerAction = 'publish' | 'rollback' | 'unchanged';

export type PublishResult =
  | {
      ok: true;
      action: PointerAction;
      release: SiteRelease;
      previousReleaseId: string | null;
      /** False when the renderer could not be told; the page then updates within its hourly revalidate. */
      cacheRefreshed: boolean;
      warnings: SpecIssue[];
    }
  | { ok: false; status: 404 | 409 | 422; error: string; issues?: SpecIssue[] };

export type UnpublishResult =
  | { ok: true; changed: boolean; previousReleaseId: string | null; cacheRefreshed: boolean }
  | { ok: false; status: 409; error: string };

const CONFLICT = 'The site changed while this was running. Reload and try again.';

const APPROVAL_BLOCK: Record<string, string> = {
  PENDING: 'This release is waiting for an approver. It goes live when it is approved.',
  REJECTED: 'An approver rejected this release, so it cannot go live',
  EXPIRED: 'Nobody approved this release in time, so it cannot go live. Build again to ask again.',
  CANCELLED: 'The approval request for this release was cancelled before anyone approved it. Build again to ask again.',
};

async function activeHostnames(websiteId: string): Promise<string[]> {
  // SEO-45: a MISCONFIGURED domain still serves the site for 14 days, so its copy is purged too.
  const rows = await prisma.siteDomain.findMany({ where: { websiteId, status: { in: ['ACTIVE', 'MISCONFIGURED'] } }, select: { hostname: true } });
  return rows.map((r) => r.hostname);
}

async function purge(site: SiteRef): Promise<boolean> {
  // The caller sees cacheRefreshed: false; SEO-43: a failed purge is queued and retried.
  return purgeSite({ id: site.id, slug: site.slug, hostnames: await activeHostnames(site.id) });
}

/**
 * Point the site at a release and make it live.
 *
 * - With `releaseId`: that release (publishing an older one is a rollback).
 * - Without: a release built from the current draft and pages. An unchanged
 *   draft reuses its existing release, so publishing twice is harmless.
 */
export async function publishWebsite(
  site: SiteRef,
  actorUserId: string,
  opts: { releaseId?: string; runId?: string } = {},
): Promise<PublishResult> {
  let target: SiteRelease;
  let warnings: SpecIssue[] = [];

  if (opts.releaseId) {
    const found = await prisma.siteRelease.findFirst({ where: { id: opts.releaseId, websiteId: site.id } });
    if (!found) return { ok: false, status: 404, error: 'Release not found' };
    target = found;
  } else {
    const built = await createRelease(site.id, actorUserId, { runId: opts.runId });
    if (!built.ok) {
      if (built.reason === 'not_found') return { ok: false, status: 404, error: 'Not found' };
      return { ok: false, status: 422, error: 'The site does not validate', issues: built.issues };
    }
    target = built.release;
    warnings = built.warnings;
  }

  // A release an approver turned down, or whose request lapsed, never goes live,
  // whether it is named or reached again through an unchanged draft.
  if (target.status === 'REJECTED') return { ok: false, status: 409, error: 'A rejected release cannot go live' };

  // ADD-1: once a release has been put to the approvers, only their approval
  // makes it live. Publishing by hand, cancelling the build that asked, or
  // letting the request lapse does not.
  const approval = await prisma.releaseApproval.findUnique({ where: { releaseId: target.id }, select: { status: true } });
  if (approval && approval.status !== 'APPROVED') {
    return { ok: false, status: 409, error: APPROVAL_BLOCK[approval.status] ?? APPROVAL_BLOCK.CANCELLED };
  }

  // A site addition's release goes live only through its own approval (ADD-10):
  // before the requester asks, there is no approval row for the check above.
  // Fail closed: an addition release that was never live needs a request that
  // points at it and is APPROVED. One no request points at any more (replaced
  // by a refreshed preview, or made while its request was withdrawn) never goes live.
  if (target.origin === 'ADDITION' && !target.publishedAt) {
    const approved = await prisma.additionRequest.findFirst({
      where: { previewReleaseId: target.id, websiteId: site.id, status: 'APPROVED' },
      select: { id: true },
    });
    if (!approved) {
      return { ok: false, status: 409, error: 'This release is a site addition that has not been approved. It goes live when it is approved.' };
    }
  } else {
    const addition = await prisma.additionRequest.findFirst({
      where: { previewReleaseId: target.id, websiteId: site.id, status: { notIn: ['APPROVED', 'LIVE'] } },
      select: { id: true },
    });
    if (addition) {
      return { ok: false, status: 409, error: 'This release is a site addition that has not been approved. It goes live when it is approved.' };
    }
  }

  // ADD-1: a build's or an addition's release goes live only after its checks (PW-208) have run.
  // Until then its verification is empty, which would otherwise read as a pass.
  if ((target.runId || target.origin === 'ADDITION') && target.verification == null && !target.publishedAt) {
    return { ok: false, status: 409, error: 'This release is still being checked. It can go live once its checks pass. If its build stopped, build again.' };
  }

  // PW-208: a release whose verification failed stays READY and cannot go live.
  const failedChecks = verificationBlocks(target.verification);
  if (failedChecks) {
    return {
      ok: false,
      status: 422,
      error: 'This release did not pass verification',
      issues: failedChecks.map((message) => ({ severity: 'error' as const, path: 'verification', message })),
    };
  }

  // Template copy and placeholder art may be previewed but never go live (PW-106).
  const spec = upgradeStoredSpec(target.spec) as unknown as SiteSpec;
  // SEO-10: template text inside a sentence blocks too; the other search findings are warnings.
  const facts = await prisma.website.findUnique({ where: { id: site.id }, select: { name: true, testSite: true } });
  const seo = seoFindings(spec, { testSite: facts?.testSite === true, slug: site.slug, name: facts?.name });
  const placeholders = [
    ...findPlaceholders(spec).map((p) => ({ severity: 'error' as const, path: p.path, message: p.message })),
    ...seo.filter((f) => f.severity === 'error'),
  ];
  if (placeholders.length) {
    return {
      ok: false,
      status: 422,
      error: 'Replace the template text and placeholder images before publishing',
      issues: placeholders,
    };
  }
  warnings = [...warnings, ...seo.filter((f) => f.severity === 'warning')];

  // PW-215: a release made from the editor's draft is audited before it first goes live.
  // A run's release was audited by the run; one that was live before is a rollback.
  if (!target.runId && !target.publishedAt && Array.isArray(spec?.pages)) {
    const audit = await auditForPublish(site.id, spec);
    if (audit.blocking.length) {
      return { ok: false, status: 422, error: 'The site did not pass the audit', issues: [...audit.blocking, ...audit.warnings] };
    }
    warnings = [...warnings, ...audit.warnings];
  }

  const previousId = site.liveReleaseId;
  if (previousId === target.id) {
    // Already live. Still make sure the legacy status agrees with the pointer.
    await prisma.website.updateMany({ where: { id: site.id, liveReleaseId: target.id }, data: { status: 'PUBLISHED' } });
    return { ok: true, action: 'unchanged', release: target, previousReleaseId: previousId, cacheRefreshed: true, warnings };
  }

  const now = new Date();
  const moved = await prisma.$transaction(async (tx) => {
    const res = await tx.website.updateMany({
      where: { id: site.id, liveReleaseId: previousId },
      data: { liveReleaseId: target.id, status: 'PUBLISHED', publishedAt: now },
    });
    if (res.count !== 1) return null;
    await tx.siteRelease.updateMany({
      where: { websiteId: site.id, status: 'LIVE', id: { not: target.id } },
      data: { status: 'SUPERSEDED' },
    });
    return tx.siteRelease.update({
      where: { id: target.id },
      data: { status: 'LIVE', publishedAt: target.publishedAt ?? now },
    });
  });
  if (!moved) return { ok: false, status: 409, error: CONFLICT };

  let action: PointerAction = 'publish';
  if (previousId) {
    const previous = await prisma.siteRelease.findUnique({ where: { id: previousId }, select: { createdAt: true } });
    if (previous && moved.createdAt < previous.createdAt) action = 'rollback';
  }

  const cacheRefreshed = await purge(site);
  // SEO-11: after the purge, so the engines fetch the new pages. Never fails the publish.
  await notifyIndexNow(site.id, spec).catch(() => 'failed');
  return {
    ok: true,
    action,
    release: moved,
    previousReleaseId: previousId,
    cacheRefreshed,
    warnings,
  };
}

/** Take the site offline: clear the pointer. Releases are kept for a later publish. */
export async function unpublishWebsite(site: SiteRef): Promise<UnpublishResult> {
  const previousId = site.liveReleaseId;
  if (!previousId) {
    await prisma.website.updateMany({ where: { id: site.id, liveReleaseId: null }, data: { status: 'DRAFT', publishedAt: null } });
    return { ok: true, changed: false, previousReleaseId: null, cacheRefreshed: true };
  }

  const done = await prisma.$transaction(async (tx) => {
    const res = await tx.website.updateMany({
      where: { id: site.id, liveReleaseId: previousId },
      data: { liveReleaseId: null, status: 'DRAFT', publishedAt: null },
    });
    if (res.count !== 1) return false;
    await tx.siteRelease.updateMany({ where: { websiteId: site.id, status: 'LIVE' }, data: { status: 'SUPERSEDED' } });
    return true;
  });
  if (!done) return { ok: false, status: 409, error: CONFLICT };

  return { ok: true, changed: true, previousReleaseId: previousId, cacheRefreshed: await purge(site) };
}
