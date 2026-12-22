import { NextRequest, NextResponse } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { archiveWebsite } from '@/lib/admin-website-archive';
import { logger } from '@/lib/logger';
import { logSystemAdminAction } from '@/lib/audit-log';
import { requireAdminForSlug } from '@/lib/require-admin';
import { GET as adminGet } from '../../[...slug]/route';
import { getRequestSession } from '@/lib/request-session';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { publishAfter, websiteOrgId } from '@/lib/live-later';

/**
 * The website detail the admin portal shows. The catch-all admin route has
 * always answered it, but this route takes precedence for /websites/:id and
 * had only DELETE, so every detail page answered 405 and showed "Website not
 * found". Same auth (checked here too, so the guard is visible) and data as the catch-all.
 */
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const slug = ['websites', params.id];
  const auth = await requireAdminForSlug(slug, 'GET');
  if (!auth.ok) return auth.error;
  return adminGet(request, { params: { slug } });
}

/**
 * Archive the website: a soft delete. Nothing is removed; see lib/admin-website-archive.
 * Needs websites:delete and a justification in the JSON body; audited either way.
 */
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  const session = await getRequestSession(request);
  if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    if (!(await hasSystemAdminPermission(session.userId, 'system_admin_portal:websites:delete'))) {
      await logSystemAdminAction({
        action: 'WEBSITE_ARCHIVE_DENIED',
        resourceType: 'Website',
        resourceId: params.id,
        resourceName: `Website ${params.id}`,
        performedBy: session.userId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    const justification = typeof body?.justification === 'string' ? body.justification.trim().slice(0, 500) : '';
    if (!justification) return NextResponse.json({ error: 'A justification is required' }, { status: 400 });

    const result = await archiveWebsite({ websiteId: params.id, actorId: session.userId, justification });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    publishSoon(topics.site(params.id).all, topics.admin.websites);
    // Its organization's website list and usage too. The result doesn't carry the org, so it is
    // read after the response.
    publishAfter(async () => {
      const orgId = await websiteOrgId(params.id);
      return orgId ? [topics.org(orgId).websites, topics.org(orgId).usage] : [];
    });
    return NextResponse.json({ archived: true, archivedAt: result.archivedAt, rendererPurged: result.purged });
  } catch (error) {
    logger.error('Failed to archive website', 'admin-website-archive', error, { websiteId: params.id });
    // Recorded like every other outcome (refusals are, in lib/admin-website-archive), as the rebuild route does.
    await logSystemAdminAction({
      action: 'WEBSITE_ARCHIVE_ERROR',
      resourceType: 'Website',
      resourceId: params.id,
      resourceName: `Website ${params.id}`,
      performedBy: session.userId,
      status: 'failure',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    }).catch(() => undefined);
    return NextResponse.json({ error: 'Failed to archive website' }, { status: 500 });
  }
}
