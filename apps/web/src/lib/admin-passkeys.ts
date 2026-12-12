import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { isGlobalAdmin } from '@/lib/admin-user-lifecycle';

/**
 * Platform admins managing other admins' passkeys (/admin/portal/security).
 *
 * Both actions change the database: revoking sets PasskeyCredential.revokedAt
 * (the passkey sign-in route refuses a revoked credential), and the requirement
 * sets User.requirePasskey. Both need a justification and are audited.
 *
 * Guards:
 * - Another GLOBAL_ADMIN's requirement is theirs to change, not a peer's.
 * - An admin cannot revoke their own last active passkey while their account
 *   requires one (the self-service route has the same rule); revoking someone
 *   else's is allowed, since that is how a lost device is cut off, and they
 *   can register a new one after signing in with their password.
 */

export const MAX_JUSTIFICATION = 500;

export type PasskeyActionResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string };

export function readJustification(body: unknown): string | null {
  const value = (body as { justification?: unknown } | null)?.justification;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_JUSTIFICATION) : null;
}

export async function setRequirePasskey(input: {
  actorId: string;
  userId: string;
  requirePasskey: boolean;
  justification: string;
}): Promise<PasskeyActionResult> {
  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true, name: true, requirePasskey: true, deletedAt: true },
  });
  if (!target || target.deletedAt) return { ok: false, status: 404, error: 'User not found' };
  const label = `${target.name ?? target.email} (${target.email})`;

  // A global admin by role (RBAC), not by account type: every portal account has GLOBAL_ADMIN as its type.
  if (target.id !== input.actorId && (await isGlobalAdmin(target.id))) {
    await logSystemAdminAction({
      action: 'PASSKEY_REQUIREMENT_DENIED',
      resourceType: 'User',
      resourceId: target.id,
      resourceName: label,
      performedBy: input.actorId,
      justification: input.justification,
      status: 'failure',
      errorMessage: 'Cannot change another GLOBAL_ADMIN’s passkey requirement',
    });
    return { ok: false, status: 403, error: 'Another Global Admin’s passkey requirement can only be changed by them.' };
  }

  const updated = await prisma.user.update({
    where: { id: target.id },
    data: { requirePasskey: input.requirePasskey },
    select: { id: true, requirePasskey: true },
  });
  await logSystemAdminAction({
    action: 'PASSKEY_REQUIREMENT_CHANGED',
    resourceType: 'User',
    resourceId: target.id,
    resourceName: label,
    performedBy: input.actorId,
    justification: input.justification,
    status: 'success',
    changes: { requirePasskey: { from: target.requirePasskey, to: input.requirePasskey } },
  });
  return { ok: true, data: updated };
}

export async function revokePasskey(input: {
  actorId: string;
  userId: string;
  credentialId: string;
  justification: string;
}): Promise<PasskeyActionResult> {
  const cred = await prisma.passkeyCredential.findFirst({
    where: { id: input.credentialId, userId: input.userId },
    select: { id: true, revokedAt: true, deviceName: true, user: { select: { email: true, name: true, requirePasskey: true } } },
  });
  if (!cred) return { ok: false, status: 404, error: 'Passkey not found' };
  if (cred.revokedAt) return { ok: false, status: 409, error: 'This passkey is already revoked' };
  const label = `${cred.deviceName || 'Passkey'} for ${cred.user.name ?? cred.user.email}`;

  // As with the requirement: revoking another Global Admin's passkeys would undo it (with none left,
  // a password signs in again), so only they revoke theirs.
  if (input.userId !== input.actorId && (await isGlobalAdmin(input.userId))) {
    await logSystemAdminAction({
      action: 'PASSKEY_REVOKE_DENIED',
      resourceType: 'PasskeyCredential',
      resourceId: cred.id,
      resourceName: label,
      performedBy: input.actorId,
      justification: input.justification,
      status: 'failure',
      errorMessage: 'Cannot revoke another Global Admin’s passkey',
      changes: { userId: input.userId },
    });
    return { ok: false, status: 403, error: 'Another Global Admin’s passkeys can only be revoked by them.' };
  }

  if (input.userId === input.actorId && cred.user.requirePasskey) {
    const active = await prisma.passkeyCredential.count({ where: { userId: input.userId, revokedAt: null } });
    if (active <= 1) {
      return {
        ok: false,
        status: 400,
        error: 'You can’t revoke your last passkey while your account requires one. Register another passkey first.',
      };
    }
  }

  const updated = await prisma.passkeyCredential.update({
    where: { id: cred.id },
    data: { revokedAt: new Date(), revokedByUserId: input.actorId },
    select: { id: true, revokedAt: true },
  });
  await logSystemAdminAction({
    action: 'PASSKEY_REVOKED',
    resourceType: 'PasskeyCredential',
    resourceId: cred.id,
    resourceName: label,
    performedBy: input.actorId,
    justification: input.justification,
    status: 'success',
    changes: { userId: input.userId },
  });
  return { ok: true, data: updated };
}
