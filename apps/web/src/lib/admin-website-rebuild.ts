/**
 * PW-212: a platform admin starts a provisioning run for a website, through
 * the same admission as a tenant rebuild (suspension, quota, budget, one run
 * per site), for the web's route (app/api/admin/websites/[id]/rebuild) and the
 * app's (MOB-33). The admin's justification is kept on the run's stage rows
 * (`input.justification`, `source: 'admin'`) and in the audit log with the
 * run id.
 *
 * An admin is not a member of the org, so the run publishes only a site that
 * is already live (keeping it current), still subject to the org's go-live
 * policy. For a site that has never been live the release is built and held
 * for the campaign to publish: an admin does not take a campaign live.
 *
 * An archived or suspended site is refused: a release built for it would go
 * out under "This campaign has ended", or unseen until the suspension lifts.
 */
import { prisma } from './database';
import { logSystemAdminAction } from './audit-log';
import { admitRun, refusalBody } from './build-admission';

export type RebuildResult =
  | { ok: true; runId: string; websiteId: string; publishes: boolean }
  | { ok: false; status: number; body: Record<string, unknown> };

export async function rebuildWebsiteAsAdmin(input: {
  websiteId: string;
  actorId: string;
  justification: string;
  /** More for the audit entries (the app's channel and device, MOB-33). */
  changes?: Record<string, unknown>;
}): Promise<RebuildResult> {
  const { websiteId, actorId, justification } = input;
  const website = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { id: true, name: true, organizationId: true, liveReleaseId: true, mode: true },
  });
  if (!website) {
    await logSystemAdminAction({
      action: 'WEBSITE_REBUILD_FAILED',
      resourceType: 'Website',
      resourceId: websiteId,
      resourceName: `Website ${websiteId}`,
      performedBy: actorId,
      justification,
      status: 'failure',
      errorMessage: 'Website not found',
      ...(input.changes ? { changes: input.changes } : {}),
    });
    return { ok: false, status: 404, body: { error: 'Website not found' } };
  }

  const resourceName = website.name || `Website ${websiteId}`;
  if (website.mode === 'ARCHIVED' || website.mode === 'SUSPENDED') {
    const archived = website.mode === 'ARCHIVED';
    const error = archived ? 'This website is archived, so it isn’t built' : 'This website is suspended, so it isn’t built until the suspension is lifted';
    await logSystemAdminAction({
      action: 'WEBSITE_REBUILD_REFUSED',
      resourceType: 'Website',
      resourceId: website.id,
      resourceName,
      performedBy: actorId,
      justification,
      changes: { ...input.changes, reason: archived ? 'site_archived' : 'site_suspended' },
      status: 'failure',
      errorMessage: error,
    });
    return { ok: false, status: 409, body: { error, reason: archived ? 'site_archived' : 'site_suspended' } };
  }

  const canPublish = website.liveReleaseId !== null;
  const run = await admitRun({
    websiteId: website.id,
    organizationId: website.organizationId,
    actorUserId: actorId,
    mode: 'rebuild',
    source: 'admin',
    canPublish,
    justification,
  });

  if (!run.ok) {
    await logSystemAdminAction({
      action: 'WEBSITE_REBUILD_REFUSED',
      resourceType: 'Website',
      resourceId: website.id,
      resourceName,
      performedBy: actorId,
      justification,
      changes: { ...input.changes, reason: run.reason, ...(run.runId ? { runId: run.runId } : {}) },
      status: 'failure',
      errorMessage: run.error,
    });
    return { ok: false, status: run.status, body: refusalBody(run) };
  }

  await logSystemAdminAction({
    action: 'WEBSITE_REBUILD',
    resourceType: 'Website',
    resourceId: website.id,
    resourceName,
    performedBy: actorId,
    justification,
    changes: { ...input.changes, runId: run.runId, source: 'admin', publishes: canPublish },
    status: 'success',
  });
  return { ok: true, runId: run.runId, websiteId: website.id, publishes: canPublish };
}
