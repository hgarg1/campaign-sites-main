/**
 * Phones signed in to the mobile app (MOB-2).
 *
 * A device row is made when someone signs in on the app (MOB-3), and the session
 * token the app gets names it (lib/session-auth). Signing a device out sets
 * revokedAt: its session stops working on its next request, and its push token
 * is dropped so a phone that is signed out gets no more notifications.
 *
 * A person signs their own phones out from their profile or the app
 * (/api/auth/devices); an admin signs a user's phone out with a justification,
 * audited (/api/admin/users/[id]/devices).
 */

import { prisma } from './database';
import { logSystemAdminAction } from './audit-log';
import { sessionMaxAgeSeconds } from './security-config';
import { isGlobalAdmin } from './admin-user-lifecycle';
import { deviceSessionKey } from './live-session-key';
import { endSession } from './live-publish';

export const MOBILE_PLATFORMS = ['ios', 'android'] as const;
export type MobilePlatform = (typeof MOBILE_PLATFORMS)[number];

/** Longest device name or app version kept; the app reports these, so they are trimmed and capped. */
const MAX_LABEL = 80;

function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // Control characters out, whitespace collapsed: the name is shown in lists and audit rows.
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, MAX_LABEL) : null;
}

export function isMobilePlatform(value: unknown): value is MobilePlatform {
  return typeof value === 'string' && (MOBILE_PLATFORMS as readonly string[]).includes(value);
}

/** Record a phone the user has just signed in on. Each sign-in is a new device row. */
export async function registerMobileDevice(input: {
  userId: string;
  platform: MobilePlatform;
  name?: unknown;
  appVersion?: unknown;
  signInMethod?: 'password' | 'passkey';
  passkeyCredentialId?: string;
}) {
  if (!isMobilePlatform(input.platform)) throw new Error('Unknown mobile platform');
  return prisma.mobileDevice.create({
    data: {
      userId: input.userId,
      platform: input.platform,
      name: label(input.name),
      appVersion: label(input.appVersion),
      signInMethod: input.signInMethod ?? null,
      passkeyCredentialId: input.passkeyCredentialId ?? null,
      lastSeenAt: new Date(),
    },
    select: { id: true, platform: true, name: true, createdAt: true },
  });
}

/**
 * Sign a device out. Returns false when there is no such device for that user,
 * or it was already signed out; nothing changes then. When it was signed out,
 * its live sockets close (PUSH-8: `control:session-ended:d-<id>`, 4401), whoever
 * signed it out: the phone itself, its owner elsewhere, an admin, or a new
 * sign-in on the phone replacing it.
 */
export async function revokeMobileDevice(input: {
  deviceId: string;
  userId: string;
  revokedByUserId: string;
}): Promise<boolean> {
  const { count } = await prisma.mobileDevice.updateMany({
    where: { id: input.deviceId, userId: input.userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedByUserId: input.revokedByUserId, pushToken: null },
  });
  if (count > 0) endSession(deviceSessionKey(input.deviceId));
  return count > 0;
}

export type MobileDeviceView = {
  id: string;
  platform: string;
  name: string | null;
  appVersion: string | null;
  signedInAt: string;
  lastSeenAt: string | null;
};

/**
 * The phones a person is signed in on: not signed out, and signed in recently
 * enough that the session is still within the sign-in length (a device row is
 * made at sign-in, so its createdAt is its session's start). Newest first.
 */
export async function listSignedInDevices(userId: string, now = Date.now()): Promise<MobileDeviceView[]> {
  const maxAgeMs = (await sessionMaxAgeSeconds()) * 1000;
  const rows = await prisma.mobileDevice.findMany({
    where: { userId, revokedAt: null, createdAt: { gt: new Date(now - maxAgeMs) } },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, platform: true, name: true, appVersion: true, createdAt: true, lastSeenAt: true },
  });
  return rows.map((d) => ({
    id: d.id,
    platform: d.platform,
    name: d.name,
    appVersion: d.appVersion,
    signedInAt: d.createdAt.toISOString(),
    lastSeenAt: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
  }));
}

/** How a phone is named in lists and audit rows. */
export function deviceLabel(device: { name: string | null; platform: string }): string {
  return device.name ?? (device.platform === 'ios' ? 'iPhone' : device.platform === 'android' ? 'Android phone' : 'Phone');
}

export type AdminDeviceResult = { ok: true } | { ok: false; status: 403 | 404 | 409; error: string };

/**
 * An admin signs one of a user's phones out (a lost or stolen phone). Audited
 * with the justification, like the other account actions. Another Global
 * Admin's phones are theirs to sign out (as with their passkey requirement):
 * the attempt is refused and audited.
 */
export async function signOutDeviceAsAdmin(input: {
  actorId: string;
  userId: string;
  deviceId: string;
  justification: string;
  /** More for the audit record (the app's channel and device, MOB-31). */
  changes?: Record<string, unknown>;
}): Promise<AdminDeviceResult> {
  const device = await prisma.mobileDevice.findFirst({
    where: { id: input.deviceId, userId: input.userId },
    select: { id: true, name: true, platform: true, revokedAt: true, user: { select: { email: true, name: true } } },
  });
  if (!device) return { ok: false, status: 404, error: 'Device not found' };
  const resourceName = `${deviceLabel(device)} for ${device.user.name ?? device.user.email}`;
  // A global admin by role (RBAC), not by account type: every portal account has GLOBAL_ADMIN as its type.
  if (input.userId !== input.actorId && (await isGlobalAdmin(input.userId))) {
    await logSystemAdminAction({
      action: 'MOBILE_DEVICE_SIGN_OUT_DENIED',
      resourceType: 'MobileDevice',
      resourceId: device.id,
      resourceName,
      performedBy: input.actorId,
      justification: input.justification,
      status: 'failure',
      errorMessage: 'Cannot sign out another GLOBAL_ADMIN’s phone',
      changes: { ...input.changes, userId: input.userId },
    });
    return { ok: false, status: 403, error: 'Another Global Admin’s phones can only be signed out by them.' };
  }
  if (device.revokedAt) return { ok: false, status: 409, error: 'This device is already signed out' };
  const done = await revokeMobileDevice({ deviceId: device.id, userId: input.userId, revokedByUserId: input.actorId });
  if (!done) return { ok: false, status: 409, error: 'This device is already signed out' };
  await logSystemAdminAction({
    action: 'MOBILE_DEVICE_SIGNED_OUT',
    resourceType: 'MobileDevice',
    resourceId: device.id,
    resourceName,
    performedBy: input.actorId,
    justification: input.justification,
    status: 'success',
    changes: { ...input.changes, userId: input.userId },
  });
  return { ok: true };
}
