import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { cancelRun } from '@/lib/build-runs';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * PW-210: cancels the site's running build. The live release is untouched.
 *   200 { cancelled: true, runId }
 *   409 { reason: 'no_run' | 'starting' }   nothing to cancel, or the run has no id yet
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: { orgId: string; websiteId: string } }
) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'update' },
  });
  if (!access.ok) return access.response;

  try {
    const result = await cancelRun({
      websiteId: access.website!.id,
      organizationId: params.orgId,
      actorUserId: access.userId,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error, reason: result.reason }, { status: result.status });
    }
    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: access.userId,
      action: 'website.build.cancel',
      extra: { websiteId: access.website!.id, runId: result.runId },
    });
    // The run's jobs, the site's build slot, and any approval it was waiting on.
    const site = topics.site(access.website!.id);
    publishSoon(site.build, site.releases, topics.org(params.orgId).websites, topics.admin.websites, topics.admin.jobs);
    return NextResponse.json({ cancelled: true, runId: result.runId });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
