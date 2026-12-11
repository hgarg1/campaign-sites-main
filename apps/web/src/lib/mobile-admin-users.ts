/**
 * MOB-31: Users in the admin workspace. The web's own functions (the users
 * list, the user page, the lifecycle rules, device sign-out), reshaped for
 * the app, with each action audited as on the web plus the channel and the
 * device it came from.
 */
import type { MobileAdminUserDetail, MobileAdminUserRow } from '@campaignsites/api-types';
import { logSystemAdminAction } from './audit-log';
import { getAdminUserDetail } from './admin-user-detail';
import { changeUserLifecycle } from './admin-user-lifecycle';
import { listAdminUsers } from './admin-users';
import { MAX_JUSTIFICATION } from './admin-passkeys';
import { deviceLabel, listSignedInDevices, signOutDeviceAsAdmin } from './mobile-devices';
import { mobileChanges, type DenialAudit } from './mobile-admin';

export const PAGE_SIZE = 25;
/** As the web asks for a device sign-out; the lifecycle actions use the same here. */
export const MIN_JUSTIFICATION = 10;

/** The reason given, trimmed and capped as on the web; null when too short. */
export function readReason(body: unknown): string | null {
  const value = (body as { justification?: unknown } | null)?.justification;
  if (typeof value !== 'string') return null;
  const reason = value.trim().slice(0, MAX_JUSTIFICATION);
  return reason.length >= MIN_JUSTIFICATION ? reason : null;
}

export async function searchUsers(query: string, page: number): Promise<{ users: MobileAdminUserRow[]; total: number; page: number; pageSize: number }> {
  const search = query.trim().slice(0, 100);
  const { data, pagination } = await listAdminUsers({ search: search || null }, page, PAGE_SIZE);
  return {
    users: data.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, lastLogin: u.lastLogin, organizationCount: u.organizationCount })),
    total: pagination.total,
    page: pagination.page,
    pageSize: pagination.pageSize,
  };
}

export async function userDetail(id: string): Promise<MobileAdminUserDetail | null> {
  const [user, devices] = await Promise.all([getAdminUserDetail(id), listSignedInDevices(id)]);
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    lastLogin: user.lastLogin,
    suspendedAt: user.suspendedAt,
    suspendedBy: user.suspendedBy ? user.suspendedBy.name ?? user.suspendedBy.email : null,
    passkeyCount: user.passkeyCount,
    organizations: user.organizations.map((o) => ({ id: o.id, name: o.name, role: o.memberRole })),
    adminRoles: user.systemAdmin?.isActive ? user.systemAdmin.roles.map((r) => r.name) : [],
    devices: devices.map((d) => ({ id: d.id, label: deviceLabel(d), platform: d.platform, appVersion: d.appVersion, signedInAt: d.signedInAt, lastSeenAt: d.lastSeenAt })),
  };
}

type Who = { userId: string; deviceId: string };
type Outcome = { ok: true } | { ok: false; status: number; error: string };

/** The web's audit names (lib/admin-user-lifecycle-route). */
const AUDIT = {
  suspend: { denied: 'SUSPEND_USER_DENIED', failed: 'SUSPEND_USER_FAILED', success: 'SUSPEND_USER', error: 'SUSPEND_USER_ERROR' },
  unsuspend: { denied: 'UNSUSPEND_USER_DENIED', failed: 'UNSUSPEND_USER_FAILED', success: 'UNSUSPEND_USER', error: 'UNSUSPEND_USER_ERROR' },
} as const;

/** A refusal for want of the claim, audited on the person as the web's route does. */
export function userDenial(action: 'suspend' | 'unsuspend', targetId: string): DenialAudit {
  return { action: AUDIT[action].denied, resourceType: 'User', resourceId: targetId, resourceName: `User ${targetId}` };
}

/** A refused step-up (no passkey confirmation for this target): a token used without its phone's owner shows up in the log. */
export async function auditStepUpRefused(who: Who, target: { kind: 'user'; id: string } | { kind: 'device'; id: string }, justification: string): Promise<void> {
  await logSystemAdminAction({
    action: target.kind === 'user' ? AUDIT.suspend.denied : 'MOBILE_DEVICE_SIGN_OUT_DENIED',
    resourceType: target.kind === 'user' ? 'User' : 'MobileDevice',
    resourceId: target.id,
    resourceName: target.kind === 'user' ? `User ${target.id}` : `Device ${target.id}`,
    performedBy: who.userId,
    justification,
    status: 'failure',
    errorMessage: 'Step-up required',
    changes: mobileChanges(who.deviceId),
  });
}

/** Something threw: audited as the web does (SUSPEND_USER_ERROR), the response staying generic. */
export async function auditLifecycleError(who: Who, action: 'suspend' | 'unsuspend', targetId: string, justification: string, error: unknown): Promise<void> {
  await logSystemAdminAction({
    action: AUDIT[action].error,
    resourceType: 'User',
    resourceId: targetId,
    resourceName: `User ${targetId}`,
    performedBy: who.userId,
    justification,
    status: 'failure',
    errorMessage: error instanceof Error ? error.message : 'Unknown error',
    changes: mobileChanges(who.deviceId),
  }).catch(() => undefined);
}

/** Suspend or reinstate, by the web's rules (not yourself, not the last active Global_Admin), audited as on the web. */
export async function changeUserFromApp(who: Who, action: 'suspend' | 'unsuspend', targetId: string, justification: string): Promise<Outcome> {
  const result = await changeUserLifecycle(action, targetId, who.userId);
  const name = result.user ? `${result.user.name} (${result.user.email})` : `User ${targetId}`;
  await logSystemAdminAction({
    action: result.ok ? AUDIT[action].success : AUDIT[action].failed,
    resourceType: 'User',
    resourceId: targetId,
    resourceName: name,
    performedBy: who.userId,
    justification,
    status: result.ok ? 'success' : 'failure',
    errorMessage: result.ok ? undefined : result.error,
    changes: mobileChanges(who.deviceId),
  });
  return result.ok ? { ok: true } : { ok: false, status: result.status, error: result.error };
}

/** Sign one of a user's phones out, by the web's rules. Never the phone asking: that is More's Sign out. */
export async function signOutDeviceFromApp(who: Who, userId: string, deviceId: string, justification: string): Promise<Outcome> {
  if (deviceId === who.deviceId) return { ok: false, status: 409, error: 'This is the device you’re using. Sign it out from More.' };
  return signOutDeviceAsAdmin({ actorId: who.userId, userId, deviceId, justification, changes: mobileChanges(who.deviceId) });
}
