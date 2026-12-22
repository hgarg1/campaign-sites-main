/**
 * POST /api/admin/users/[id]/role - give a user one system-admin role.
 * Body: { roleId: string, justification: string }
 *
 * The same records, claims and audit actions as /api/admin/system-admins/[id]/roles
 * (system_admin_portal:rbac:assign_role, plus rbac:revoke_role when the user held
 * other roles; ROLE_ASSIGNED / ROLE_REVOKED), addressed by User.id so the user page
 * does not need to know the SystemAdmin id. The chosen role replaces the others.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { requireAdmin } from '@/lib/require-admin';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { setSystemAdminRole } from '@/lib/admin-role-assignment';
import { accessChangedSoon, publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:rbac:assign_role');
  if (!auth.ok) return auth.error;
  const actorId = auth.userId;

  try {
    const body = (await request.json().catch(() => ({}))) as { roleId?: unknown; justification?: unknown };
    const roleId = typeof body.roleId === 'string' ? body.roleId : '';
    const justification = typeof body.justification === 'string' ? body.justification.trim() : '';
    if (!roleId || !justification) {
      return NextResponse.json({ error: 'roleId and justification are required' }, { status: 400 });
    }

    // No self-escalation, as on the system-admins roles route.
    if (params.id === actorId) {
      return NextResponse.json({ error: 'You cannot modify your own role assignments' }, { status: 403 });
    }

    const user = await prisma.user.findUnique({
      where: { id: params.id },
      select: { id: true, email: true, name: true, role: true, deletedAt: true },
    });
    if (!user || user.deletedAt) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    if (user.role === 'USER') {
      return NextResponse.json(
        { error: 'Only admin accounts can hold a system admin role. Create a system admin account instead.' },
        { status: 400 }
      );
    }

    // Replacing a role revokes the old one, which has its own claim.
    const held = await prisma.systemAdminRoleAssignment.count({
      where: { admin: { userId: user.id }, roleId: { not: roleId } },
    });
    if (held > 0 && !(await hasSystemAdminPermission(actorId, 'system_admin_portal:rbac:revoke_role'))) {
      return NextResponse.json(
        { error: 'Insufficient permissions for system_admin_portal:rbac:revoke_role' },
        { status: 403 }
      );
    }

    const result = await prisma.$transaction((tx) => setSystemAdminRole(tx, { user, roleId, actorId }));
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    const who = user.name || user.email;
    for (const old of result.revoked) {
      await logSystemAdminAction({
        action: 'ROLE_REVOKED',
        resourceType: 'SystemAdminRoleAssignment',
        resourceId: old.assignmentId,
        resourceName: `${who} ← ${old.name}`,
        performedBy: actorId,
        justification,
        status: 'success',
      });
    }
    if (result.assigned) {
      await logSystemAdminAction({
        action: 'ROLE_ASSIGNED',
        resourceType: 'SystemAdminRoleAssignment',
        resourceId: result.assignmentId,
        resourceName: `${who} ← ${result.role.name}`,
        performedBy: actorId,
        justification,
        status: 'success',
      });
    }

    if (result.assigned || result.revoked.length > 0) {
      publishSoon(topics.admin.rbac, topics.admin.users, topics.admin.user(user.id));
      // PUSH-8: their claims changed; their sockets ask again.
      accessChangedSoon(user.id);
    }
    return NextResponse.json({
      message: result.assigned ? `${who} now holds ${result.role.name}` : `${who} already holds ${result.role.name}`,
      data: { systemAdminId: result.systemAdminId, role: result.role, revoked: result.revoked.map((r) => r.name) },
    });
  } catch (error) {
    console.error('Failed to set system admin role:', error);
    return NextResponse.json({ error: 'Failed to change role' }, { status: 500 });
  }
}
