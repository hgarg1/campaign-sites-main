/**
 * Suspend, unsuspend and soft-delete a user account from the admin portal.
 *
 * Every route that changes an account's lifecycle (the per-user suspend,
 * unsuspend and delete routes, and the batch delete route) goes through here,
 * so they share one set of rules:
 *
 *  - an admin cannot act on their own account;
 *  - the last active global admin cannot be suspended or deleted, or nobody
 *    would be left who can undo it;
 *  - the state change is real: `suspendedAt`/`suspendedBy` are set or cleared,
 *    and deletion sets `deletedAt`. Sessions are refused for suspended and
 *    deleted users (see parseAndVerifySessionToken), so the change takes
 *    effect on the user's next request.
 *
 * Callers keep their own permission checks, justification rules and audit log
 * entries; this module only decides and writes.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { accessChangedSoon } from '@/lib/live-publish';

/** The RBAC role that carries full portal access. */
export const GLOBAL_ADMIN_ROLE_NAME = 'Global_Admin';

export type LifecycleAction = 'suspend' | 'unsuspend' | 'delete';

export type LifecycleTarget = { id: string; email: string; name: string | null };

export type LifecycleResult =
  | { ok: true; user: LifecycleTarget }
  | { ok: false; status: number; error: string; user?: LifecycleTarget };

type Tx = Prisma.TransactionClient;

const VERB: Record<LifecycleAction, string> = { suspend: 'suspend', unsuspend: 'unsuspend', delete: 'delete' };

/**
 * Whether `userId` is a global admin, by the test globalAdminStanding uses: the Global_Admin RBAC
 * role through an active SystemAdmin record. For the rules that protect one
 * global admin from another (their phones, their passkeys and passkey requirement).
 */
export async function isGlobalAdmin(userId: string): Promise<boolean> {
  const n = await prisma.systemAdmin.count({
    where: { userId, isActive: true, roleAssignments: { some: { role: { name: GLOBAL_ADMIN_ROLE_NAME } } } },
  });
  return n > 0;
}

/**
 * Is `userId` a global admin, and is anyone else an active one? A global admin
 * holds the Global_Admin RBAC role through an active SystemAdmin record, the
 * same test role changes use (admin-role-assignment). The GLOBAL_ADMIN account
 * type is not enough: every portal account has it, including admins whose role
 * limits them, and counting those would let the last holder of Global_Admin be
 * suspended or deleted, leaving nobody able to manage roles. "Active" means
 * neither suspended nor deleted.
 */
async function globalAdminStanding(tx: Tx, userId: string) {
  const rbacGlobals = await tx.systemAdmin.findMany({
    where: { isActive: true, roleAssignments: { some: { role: { name: GLOBAL_ADMIN_ROLE_NAME } } } },
    select: { userId: true },
  });
  const rbacIds = rbacGlobals.map((a) => a.userId);
  const isGlobal = rbacIds.includes(userId);
  if (!isGlobal) return { isGlobal, othersActive: 0 };

  const others = rbacIds.filter((id) => id !== userId);
  const othersActive = others.length
    ? await tx.user.count({ where: { id: { in: others }, deletedAt: null, suspendedAt: null } })
    : 0;
  return { isGlobal, othersActive };
}

async function apply(tx: Tx, action: LifecycleAction, targetId: string, actorId: string, now: Date): Promise<LifecycleResult> {
  if (targetId === actorId) {
    return { ok: false, status: 400, error: `You cannot ${VERB[action]} your own account` };
  }

  const target = await tx.user.findUnique({
    where: { id: targetId },
    select: { id: true, email: true, name: true, role: true, deletedAt: true, suspendedAt: true },
  });
  if (!target) return { ok: false, status: 404, error: 'User not found' };
  const user = { id: target.id, email: target.email, name: target.name };

  if (target.deletedAt) {
    return { ok: false, status: 409, error: 'User is already deleted', user };
  }
  if (action === 'suspend' && target.suspendedAt) {
    return { ok: false, status: 409, error: 'User is already suspended', user };
  }
  if (action === 'unsuspend' && !target.suspendedAt) {
    return { ok: false, status: 409, error: 'User is not suspended', user };
  }

  // Taking away an active global admin must leave at least one other.
  // (A suspended global admin being deleted is already not counted as active.)
  if (action !== 'unsuspend' && !target.suspendedAt) {
    const standing = await globalAdminStanding(tx, target.id);
    if (standing.isGlobal && standing.othersActive === 0) {
      return { ok: false, status: 409, error: `Cannot ${VERB[action]} the last active global admin`, user };
    }
  }

  // Conditional writes: if another request changed the account in between,
  // nothing is written and the caller is told so.
  const written =
    action === 'suspend'
      ? await tx.user.updateMany({
          where: { id: target.id, deletedAt: null, suspendedAt: null },
          // Sessions from before stay ended once reinstated (lib/session-auth).
          data: { suspendedAt: now, suspendedBy: actorId, sessionsRevokedAt: now },
        })
      : action === 'unsuspend'
        ? await tx.user.updateMany({
            where: { id: target.id, deletedAt: null, suspendedAt: { not: null } },
            // Stamped again: a sign-in that passed its suspension check just before the suspension
            // landed got its session afterwards; reinstating mustn't bring that one back either.
            data: { suspendedAt: null, suspendedBy: null, sessionsRevokedAt: now },
          })
        : await tx.user.updateMany({
            where: { id: target.id, deletedAt: null },
            data: { deletedAt: now },
          });

  if (written.count !== 1) {
    return { ok: false, status: 409, error: 'The account changed while this request ran; reload and try again', user };
  }
  // Suspending or deleting signs the person's phones out for good (MOB-31's
  // security audit): otherwise lifting a suspension would bring back a
  // phone's token, and its notifications, even one taken while suspended.
  // Reinstating does too: any phone still signed in then was signed in during the suspension (a sign-in
  // that raced it), as suspending signed out all the others.
  await tx.mobileDevice.updateMany({
    where: { userId: target.id, revokedAt: null },
    data: { revokedAt: now, revokedByUserId: actorId, pushToken: null },
  });
  return { ok: true, user };
}

/**
 * Run one lifecycle action. Serializable, so two admins suspending the last two
 * global admins at the same moment cannot both succeed.
 *
 * Once it commits, the person's live sockets close and ask again (PUSH-8): after
 * a suspension or deletion the new ticket is refused; reinstating also revoked
 * every session (sessionsRevokedAt), so theirs are refused too until they sign in.
 */
export async function changeUserLifecycle(
  action: LifecycleAction,
  targetId: string,
  actorId: string,
  now: Date = new Date()
): Promise<LifecycleResult> {
  try {
    const result = await prisma.$transaction((tx) => apply(tx, action, targetId, actorId, now), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    if (result.ok) accessChangedSoon(targetId);
    return result;
  } catch (err) {
    // P2034: serialization failure under concurrent writes.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') {
      return { ok: false, status: 409, error: 'Another change to admin accounts ran at the same time; try again' };
    }
    throw err;
  }
}

export const suspendUserAccount = (targetId: string, actorId: string, now?: Date) =>
  changeUserLifecycle('suspend', targetId, actorId, now);
export const unsuspendUserAccount = (targetId: string, actorId: string, now?: Date) =>
  changeUserLifecycle('unsuspend', targetId, actorId, now);
export const deleteUserAccount = (targetId: string, actorId: string, now?: Date) =>
  changeUserLifecycle('delete', targetId, actorId, now);
