import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { notifyAdmins } from '@/lib/notifications';
import { getAdminUserDetail } from '@/lib/admin-user-detail';
import { runLifecycleRoute, type LifecycleRouteSpec } from '@/lib/admin-user-lifecycle-route';
import { getRequestUserId } from '@/lib/request-session';
import { accessChangedSoon, publishSoon, securityFor } from '@/lib/live-publish';
import { publishAfter, securityTopicsOf } from '@/lib/live-later';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

interface RouteParams {
  params: {
    id: string;
  };
}

// GET /api/admin/users/[id] - User details: real status, last sign-in, organizations,
// system-admin role and an activity feed of recorded events.
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireAdmin('system_admin_portal:users:read');
  if (!auth.ok) return auth.error;

  try {
    const detail = await getAdminUserDetail(params.id);
    if (!detail) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    return NextResponse.json({ data: detail }, { status: 200 });
  } catch (error) {
    console.error('Failed to fetch user:', error);
    return NextResponse.json({ error: 'Failed to fetch user' }, { status: 500 });
  }
}

// PATCH /api/admin/users/[id] - Update user (role change, etc.)
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const adminId = await getRequestUserId(request);

    if (!adminId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = params.id;

    // Prevent self-updates (except name)
    if (userId === adminId) {
      return NextResponse.json({ error: 'Cannot update your own role' }, { status: 400 });
    }

    // Check permission for user updates
    const hasPermission = await hasSystemAdminPermission(
      adminId,
      'system_admin_portal:users:update'
    );
    if (!hasPermission) {
      await logSystemAdminAction({
        action: 'USER_UPDATE_DENIED',
        resourceType: 'User',
        resourceId: userId,
        resourceName: `User ${userId}`,
        performedBy: adminId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });

      return NextResponse.json({ error: 'Forbidden: insufficient permissions' }, { status: 403 });
    }

    const body = (await request.json()) as { role?: string; name?: string; justification?: string };

    // The account type only. A system-admin (RBAC) role is set through
    // POST /api/admin/users/[id]/role.
    if (body.role !== undefined && !['USER', 'ADMIN', 'GLOBAL_ADMIN'].includes(body.role)) {
      return NextResponse.json({ error: 'role must be USER, ADMIN or GLOBAL_ADMIN' }, { status: 400 });
    }

    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // If changing role, require justification
    if (body.role && body.role !== existing.role && !body.justification) {
      return NextResponse.json(
        { error: 'justification is required when changing user role' },
        { status: 400 }
      );
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(body.name !== undefined && { name: body.name }),
        ...(body.role !== undefined && { role: body.role as any }),
      },
    });

    if (body.role && body.role !== existing.role) {
      notifyAdmins({
        type: 'USER_ROLE_CHANGED',
        title: 'User role changed',
        body: `${existing.name ?? existing.email}'s role changed from ${existing.role} to ${body.role}.`,
        actorId: adminId,
      }).catch(() => {});

      // Log the role change
      await logSystemAdminAction({
        action: 'USER_ROLE_CHANGED',
        resourceType: 'User',
        resourceId: updated.id,
        resourceName: `${updated.name} (${updated.email})`,
        performedBy: adminId,
        justification: body.justification || 'Role change',
        status: 'success',
        changes: {
          from: { role: existing.role },
          to: { role: updated.role },
        },
      });
    }

    if (body.name && body.name !== existing.name) {
      await logSystemAdminAction({
        action: 'USER_NAME_CHANGED',
        resourceType: 'User',
        resourceId: updated.id,
        resourceName: `${updated.name} (${updated.email})`,
        performedBy: adminId,
        status: 'success',
        changes: {
          from: { name: existing.name },
          to: { name: updated.name },
        },
      });
    }

    // The security and passkey lists show admins' names and roles: when either role is an admin's.
    publishSoon(topics.admin.users, topics.admin.user(updated.id), topics.user(updated.id).profile, ...securityFor(existing.role, body.role));
    // PUSH-8: the account type decides admin access on the web; their sockets ask again.
    if (body.role && body.role !== existing.role) accessChangedSoon(updated.id);
    return NextResponse.json(
      {
        message: 'User updated successfully',
        data: { id: updated.id, email: updated.email, name: updated.name, role: updated.role },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Failed to update user:', error);

    const sessionUserId = await getRequestUserId(request).catch(() => null);
    if (sessionUserId) {
      try {
        await logSystemAdminAction({
          action: 'USER_UPDATE_ERROR',
          resourceType: 'User',
          resourceId: params.id,
          resourceName: `User ${params.id}`,
          performedBy: sessionUserId,
          status: 'failure',
          errorMessage: error instanceof Error ? error.message : 'Unknown error',
        });
      } catch (logError) {
        console.error('Failed to log error:', logError);
      }
    }

    return NextResponse.json({ error: 'Failed to update user' }, { status: 500 });
  }
}

const DELETE_SPEC: LifecycleRouteSpec = {
  action: 'delete',
  claim: 'system_admin_portal:users:delete',
  audit: { denied: 'USER_DELETE_DENIED', failed: 'USER_DELETE_FAILED', success: 'USER_DELETED', error: 'USER_DELETE_ERROR' },
  justificationRequired: false,
  defaultJustification: 'User deleted from the admin portal',
  successMessage: 'User deleted. The account is signed out and can no longer sign in.',
  resultStatus: 'deleted',
};

// DELETE /api/admin/users/[id] - Soft-delete a user (sets deletedAt; their sessions stop
// working). Optional body: { justification }.
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const res = await runLifecycleRoute(request, params.id, DELETE_SPEC, (adminId) =>
    hasSystemAdminPermission(adminId, 'system_admin_portal:users:delete')
  );
  if (res.ok) {
    publishSoon(topics.admin.users, topics.admin.user(params.id), topics.user(params.id).profile);
    // A deleted admin leaves the security and passkey lists.
    publishAfter(() => securityTopicsOf(params.id));
  }
  return res;
}
