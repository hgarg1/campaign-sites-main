/**
 * API endpoint to suspend an organization
 * POST /api/admin/organizations/{orgId}/suspend
 */

import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/database';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { emitDomainEvent } from '@/lib/domain-events';

export const dynamic = 'force-dynamic';

async function getAuthenticatedUserId() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get('campaignsites_session')?.value;
  if (!sessionToken) return null;
  const parsedToken = await parseAndVerifySessionToken(sessionToken);
  return parsedToken?.userId ?? null;
}

export async function POST(
  request: NextRequest,
  { params }: { params: { orgId: string } }
) {
  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check RBAC permission
    const canSuspend = await hasSystemAdminPermission(
      userId,
      'system_admin_portal:organizations:suspend'
    );
    if (!canSuspend) {
      await logSystemAdminAction({
        action: 'ORGANIZATION_SUSPEND_DENIED',
        resourceType: 'Organization',
        resourceId: params.orgId,
        resourceName: 'Unknown',
        performedBy: userId,
        justification: 'Permission denied',
        status: 'failure',
      });
      return NextResponse.json(
        { error: 'Forbidden: insufficient permissions' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { justification } = body;

    if (!justification) {
      return NextResponse.json(
        { error: 'justification is required' },
        { status: 400 }
      );
    }

    // Get org before update
    const org = await prisma.organization.findUnique({
      where: { id: params.orgId },
      select: { id: true, name: true, ownStatus: true },
    });

    if (!org) {
      return NextResponse.json(
        { error: 'Organization not found' },
        { status: 404 }
      );
    }

    if (org.ownStatus !== 'ACTIVE') {
      return NextResponse.json(
        { error: 'Only ACTIVE organizations can be suspended' },
        { status: 400 }
      );
    }

    // Update status
    const updated = await prisma.organization.update({
      where: { id: params.orgId },
      data: { ownStatus: 'SUSPENDED' },
      select: { id: true, name: true, ownStatus: true },
    });

    // Audit log
    await logSystemAdminAction({
      action: 'ORGANIZATION_SUSPENDED',
      resourceType: 'Organization',
      resourceId: params.orgId,
      resourceName: org.name,
      performedBy: userId,
      justification,
      changes: { ownStatus: 'SUSPENDED' },
      status: 'success',
    });

    await emitDomainEvent('org.suspended', { orgId: params.orgId, actorUserId: userId, source: 'admin.suspend' });

    return NextResponse.json(updated, { status: 200 });
  } catch (error) {
    console.error('Failed to suspend organization:', error);
    return NextResponse.json(
      { error: 'Failed to suspend organization' },
      { status: 500 }
    );
  }
}
