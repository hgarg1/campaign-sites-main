import { NextRequest, NextResponse } from 'next/server';
import { getRequestSession } from '@/lib/request-session';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { rebuildWebsiteAsAdmin } from '@/lib/admin-website-rebuild';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

/**
 * PW-212: a platform admin starts a provisioning run for a website, through
 * the same admission as a tenant rebuild (lib/admin-website-rebuild, shared
 * with the app's admin workspace, MOB-33). The admin's justification is
 * required, and kept on the run and in the audit log with the run id.
 */

const MAX_JUSTIFICATION = 1000;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const session = await getRequestSession(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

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

    const result = await rebuildWebsiteAsAdmin({ websiteId: params.id, actorId: session.userId, justification });
    if (!result.ok) return NextResponse.json(result.body, { status: result.status });
    // The run's own stages publish as they go (the org's website list among them).
    publishSoon(topics.site(result.websiteId).build, topics.admin.websites, topics.admin.jobs);
    return NextResponse.json({ runId: result.runId, websiteId: result.websiteId, publishes: result.publishes }, { status: 202 });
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
