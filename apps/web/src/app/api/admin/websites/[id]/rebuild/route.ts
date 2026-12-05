import { NextRequest, NextResponse } from 'next/server';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { admitRun, refusalBody } from '@/lib/build-admission';

/**
 * PW-212: a platform admin starts a provisioning run for a website, through
 * the same admission as a tenant rebuild (suspension, quota, budget, one run
 * per site). The admin's justification is required and is kept on the run's
 * stage rows (`input.justification`, `source: 'admin'`) and in the audit log
 * with the run id.
 *
 * An admin is not a member of the org, so the run publishes only a site that
 * is already live (keeping it current), still subject to the org's go-live
 * policy. For a site that has never been live the release is built and held
 * for the campaign to publish: an admin does not take a campaign live.
 */

const MAX_JUSTIFICATION = 1000;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const sessionToken = request.cookies.get('campaignsites_session')?.value;
  if (!sessionToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const session = await parseAndVerifySessionToken(sessionToken);
  if (!session) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });

  try {
    const hasPermission = await hasSystemAdminPermission(session.userId, 'system_admin_portal:websites:write');
    if (!hasPermission) {
      await logSystemAdminAction({
        action: 'WEBSITE_REBUILD_DENIED',
        resourceType: 'Website',
        resourceId: params.id,
        resourceName: `Website ${params.id}`,
        performedBy: session.userId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
    }

    let body: { justification?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'justification is required' }, { status: 400 });
    }
    const justification = typeof body?.justification === 'string' ? body.justification.trim() : '';
    if (!justification) return NextResponse.json({ error: 'justification is required' }, { status: 400 });
    if (justification.length > MAX_JUSTIFICATION) {
      return NextResponse.json({ error: `justification is limited to ${MAX_JUSTIFICATION} characters` }, { status: 400 });
    }

    const website = await prisma.website.findUnique({
      where: { id: params.id },
      select: { id: true, name: true, organizationId: true, liveReleaseId: true },
    });
    if (!website) {
      await logSystemAdminAction({
        action: 'WEBSITE_REBUILD_FAILED',
        resourceType: 'Website',
        resourceId: params.id,
        resourceName: `Website ${params.id}`,
        performedBy: session.userId,
        justification,
        status: 'failure',
        errorMessage: 'Website not found',
      });
      return NextResponse.json({ error: 'Website not found' }, { status: 404 });
    }

    const canPublish = website.liveReleaseId !== null;
    const run = await admitRun({
      websiteId: website.id,
      organizationId: website.organizationId,
      actorUserId: session.userId,
      mode: 'rebuild',
      source: 'admin',
      canPublish,
      justification,
    });

    const resourceName = website.name || `Website ${params.id}`;
    if (!run.ok) {
      await logSystemAdminAction({
        action: 'WEBSITE_REBUILD_REFUSED',
        resourceType: 'Website',
        resourceId: website.id,
        resourceName,
        performedBy: session.userId,
        justification,
        changes: { reason: run.reason, ...(run.runId ? { runId: run.runId } : {}) },
        status: 'failure',
        errorMessage: run.error,
      });
      return NextResponse.json(refusalBody(run), { status: run.status });
    }

    await logSystemAdminAction({
      action: 'WEBSITE_REBUILD',
      resourceType: 'Website',
      resourceId: website.id,
      resourceName,
      performedBy: session.userId,
      justification,
      changes: { runId: run.runId, source: 'admin', publishes: canPublish },
      status: 'success',
    });
    return NextResponse.json({ runId: run.runId, websiteId: website.id, publishes: canPublish }, { status: 202 });
  } catch (error) {
    console.error('Error rebuilding website:', error);
    await logSystemAdminAction({
      action: 'WEBSITE_REBUILD_ERROR',
      resourceType: 'Website',
      resourceId: params.id,
      resourceName: `Website ${params.id}`,
      performedBy: session.userId,
      status: 'failure',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
