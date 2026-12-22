import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { prisma } from '@/lib/database';
import { cancelRun } from '@/lib/build-runs';
import { logSystemAdminAction } from '@/lib/audit-log';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * PW-211: POST /api/admin/jobs/:id/cancel — cancels the build this job belongs
 * to, through the same path as a tenant cancel (PW-210): the site's slot is
 * freed, unfinished stages are CANCELLED and the workflow run is cancelled.
 * Only the site's running build can be cancelled.
 */
export async function POST(_request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:jobs:write');
  if (!auth.ok) return auth.error;
  try {
    const job = await prisma.buildJob.findUnique({
      where: { id: params.id },
      select: { id: true, runId: true, websiteId: true, website: { select: { name: true, organizationId: true, activeRunId: true } } },
    });
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    if (!job.runId || job.website.activeRunId !== job.runId) {
      return NextResponse.json({ error: 'This job’s build is not running' }, { status: 409 });
    }
    const result = await cancelRun({ websiteId: job.websiteId, organizationId: job.website.organizationId, actorUserId: auth.userId });
    await logSystemAdminAction({
      action: result.ok ? 'BUILD_CANCELLED' : 'BUILD_CANCEL_FAILED',
      resourceType: 'Website',
      resourceId: job.websiteId,
      resourceName: job.website.name,
      performedBy: auth.userId,
      status: result.ok ? 'success' : 'failure',
      ...(result.ok ? {} : { errorMessage: result.error }),
      changes: { jobId: job.id, runId: job.runId },
    });
    if (!result.ok) return NextResponse.json({ error: result.error, reason: result.reason }, { status: result.status });
    publishSoon(
      topics.admin.jobs,
      topics.admin.websites,
      topics.site(job.websiteId).build,
      topics.org(job.website.organizationId).websites,
    );
    return NextResponse.json({ cancelled: true, runId: result.runId });
  } catch {
    return NextResponse.json({ error: 'Failed to cancel the build' }, { status: 500 });
  }
}
