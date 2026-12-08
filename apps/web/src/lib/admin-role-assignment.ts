/**
 * Give a user one system-admin (RBAC) role, through the same records the
 * /api/admin/system-admins/[id]/roles routes write: a SystemAdmin row for the
 * user and a SystemAdminRoleAssignment to the role. Used by the user page's
 * "Change Role" and by the create-user wizard, so the role an admin picks is the
 * role the account actually holds.
 *
 * "Change role" means the chosen role replaces any others the admin held.
 * Removing Global_Admin from the last active global admin is refused.
 * Permission checks and audit entries stay with the callers.
 */

import type { Prisma } from '@prisma/client';
import { GLOBAL_ADMIN_ROLE_NAME } from '@/lib/admin-user-lifecycle';

type Tx = Prisma.TransactionClient;

export type RoleAssignmentResult =
  | {
      ok: true;
      systemAdminId: string;
      role: { id: string; name: string };
      /** Roles the admin held before and no longer holds. */
      revoked: Array<{ id: string; name: string; assignmentId: string }>;
      /** False when the admin already held exactly this role. */
      assigned: boolean;
      assignmentId: string;
    }
  | { ok: false; status: number; error: string };

export async function setSystemAdminRole(
  tx: Tx,
  input: { user: { id: string; email: string; name: string | null }; roleId: string; actorId: string }
): Promise<RoleAssignmentResult> {
  const role = await tx.systemAdminRole.findUnique({ where: { id: input.roleId }, select: { id: true, name: true } });
  if (!role) return { ok: false, status: 404, error: 'Role not found' };

  const admin =
    (await tx.systemAdmin.findUnique({ where: { userId: input.user.id }, select: { id: true } })) ??
    (await tx.systemAdmin.create({
      data: { userId: input.user.id, email: input.user.email, name: input.user.name || input.user.email, isActive: true },
      select: { id: true },
    }));

  const current = await tx.systemAdminRoleAssignment.findMany({
    where: { adminId: admin.id },
    select: { id: true, roleId: true, role: { select: { id: true, name: true } } },
  });
  const toRevoke = current.filter((a) => a.roleId !== role.id);
  const kept = current.find((a) => a.roleId === role.id);

  // Taking Global_Admin away must leave another active global admin.
  if (role.name !== GLOBAL_ADMIN_ROLE_NAME && toRevoke.some((a) => a.role.name === GLOBAL_ADMIN_ROLE_NAME)) {
    const otherGlobals = await tx.systemAdmin.findMany({
      where: {
        id: { not: admin.id },
        isActive: true,
        roleAssignments: { some: { role: { name: GLOBAL_ADMIN_ROLE_NAME } } },
      },
      select: { userId: true },
    });
    const activeOthers = otherGlobals.length
      ? await tx.user.count({
          where: { id: { in: otherGlobals.map((g) => g.userId) }, deletedAt: null, suspendedAt: null },
        })
      : 0;
    if (activeOthers === 0) {
      return { ok: false, status: 409, error: 'Cannot remove Global_Admin from the last active global admin' };
    }
  }

  if (toRevoke.length) {
    await tx.systemAdminRoleAssignment.deleteMany({ where: { id: { in: toRevoke.map((a) => a.id) } } });
  }
  const assignment =
    kept ??
    (await tx.systemAdminRoleAssignment.create({
      data: { adminId: admin.id, roleId: role.id, assignedBy: input.actorId },
      select: { id: true },
    }));

  return {
    ok: true,
    systemAdminId: admin.id,
    role,
    revoked: toRevoke.map((a) => ({ id: a.role.id, name: a.role.name, assignmentId: a.id })),
    assigned: !kept,
    assignmentId: assignment.id,
  };
}
