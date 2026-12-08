/**
 * Phones signed in to the mobile app (MOB-2).
 *
 * A device row is made when someone signs in on the app (MOB-3), and the session
 * token the app gets names it (lib/session-auth). Signing a device out sets
 * revokedAt: its session stops working on its next request, and its push token
 * is dropped so a phone that is signed out gets no more notifications.
 *
 * Who may sign a device out (its owner, or an admin with a justification) is
 * decided by the routes that call this (MOB-4); this module only does it.
 */

import { prisma } from './database';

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
}) {
  if (!isMobilePlatform(input.platform)) throw new Error('Unknown mobile platform');
  return prisma.mobileDevice.create({
    data: {
      userId: input.userId,
      platform: input.platform,
      name: label(input.name),
      appVersion: label(input.appVersion),
      lastSeenAt: new Date(),
    },
    select: { id: true, platform: true, name: true, createdAt: true },
  });
}

/**
 * Sign a device out. Returns false when there is no such device for that user,
 * or it was already signed out; nothing changes then.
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
  return count > 0;
}
