import { NextRequest, NextResponse } from 'next/server';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { requireAdminForSlug } from '@/lib/require-admin';
import { GET as adminGet } from '../../[...slug]/route';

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

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const sessionToken = request.cookies.get('campaignsites_session')?.value;
    
    if (!sessionToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const session = await parseAndVerifySessionToken(sessionToken);
    
    if (!session) {
      return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
    }

    // Check permission for website delete
    const hasPermission = await hasSystemAdminPermission(
      session.userId,
      'system_admin_portal:websites:delete'
    );

    if (!hasPermission) {
      await logSystemAdminAction({
        action: 'WEBSITE_DELETE_DENIED',
        resourceType: 'Website',
        resourceId: params.id,
        resourceName: `Website ${params.id}`,
        performedBy: session.userId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });

      return NextResponse.json(
        { error: 'Insufficient permissions' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { justification } = body;

    if (!justification || typeof justification !== 'string') {
      return NextResponse.json(
        { error: 'justification is required' },
        { status: 400 }
      );
    }

    // Verify website exists
    const website = await prisma.website.findUnique({
      where: { id: params.id },
      select: { id: true, name: true },
    });

    if (!website) {
      await logSystemAdminAction({
        action: 'WEBSITE_DELETE_FAILED',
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

    // In a real implementation, this would delete the website
    // For now, we're just checking permissions
    
    // Log the action to audit log
    await logSystemAdminAction({
      action: 'WEBSITE_DELETE',
      resourceType: 'Website',
      resourceId: website.id,
      resourceName: website.name || `Website ${params.id}`,
      performedBy: session.userId,
      justification,
      status: 'success',
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting website:', error);

    const sessionToken = request.cookies.get('campaignsites_session')?.value;
    if (sessionToken) {
      try {
        const session = await parseAndVerifySessionToken(sessionToken);
        if (session) {
          await logSystemAdminAction({
            action: 'WEBSITE_DELETE_ERROR',
            resourceType: 'Website',
            resourceId: params.id,
            resourceName: `Website ${params.id}`,
            performedBy: session.userId,
            status: 'failure',
            errorMessage: error instanceof Error ? error.message : 'Unknown error',
          });
        }
      } catch (logError) {
        console.error('Failed to log error:', logError);
      }
    }

    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}



