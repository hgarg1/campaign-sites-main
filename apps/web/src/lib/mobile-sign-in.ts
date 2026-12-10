/**
 * The last step of every mobile app sign-in (password or passkey): record the
 * phone as a MobileDevice and hand the app a session token bound to it.
 *
 * The app keeps the token in the phone's secure storage and sends it as
 * `Authorization: Bearer`. It works on the routes that let the app in
 * (lib/request-session) until it expires (the sign-in length setting), the device
 * is signed out, or any of the account rules end it (password change,
 * suspension, deletion, "require a passkey").
 *
 * Signing in again on the same phone signs its previous device out, when the app
 * says which one that was and it is the same person's: a phone holds one live
 * session, and the device list does not fill up with copies of it.
 */

import { createSessionToken, type SessionMethod } from './session-auth';
import { sessionMaxAgeSeconds } from './security-config';
import { isMobilePlatform, registerMobileDevice, revokeMobileDevice, type MobilePlatform } from './mobile-devices';
import type { SignedInUser } from './password-sign-in';
import type { MobileSession } from '@campaignsites/api-types';

export type DeviceInput = {
  platform: MobilePlatform;
  name?: unknown;
  appVersion?: unknown;
  /** The device this phone signed in as before, if the app still knows it. */
  previousDeviceId?: string;
};

const DEVICE_ID = /^[a-z0-9]{1,64}$/i;

/** The `device` part of a sign-in body, or null when it does not name a platform. */
export function readDeviceInput(raw: unknown): DeviceInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const device = raw as Record<string, unknown>;
  if (!isMobilePlatform(device.platform)) return null;
  const previous = typeof device.previousDeviceId === 'string' && DEVICE_ID.test(device.previousDeviceId)
    ? device.previousDeviceId
    : undefined;
  return { platform: device.platform, name: device.name, appVersion: device.appVersion, previousDeviceId: previous };
}

/** The app reads the same type (packages/api-types), so the two cannot drift. */
export type { MobileSession };

export async function issueMobileSession(input: {
  user: SignedInUser;
  method: SessionMethod;
  device: DeviceInput;
  /** The passkey a passkey sign-in used (MOB-27: the admin workspace checks it is still live). */
  passkeyCredentialId?: string;
  requiresPasswordChange?: boolean;
  passwordExpired?: boolean;
}): Promise<MobileSession> {
  if (input.device.previousDeviceId) {
    // Scoped to this user: an id belonging to someone else changes nothing.
    await revokeMobileDevice({
      deviceId: input.device.previousDeviceId,
      userId: input.user.id,
      revokedByUserId: input.user.id,
    });
  }
  const device = await registerMobileDevice({
    userId: input.user.id,
    platform: input.device.platform,
    name: input.device.name,
    appVersion: input.device.appVersion,
    signInMethod: input.method,
    passkeyCredentialId: input.method === 'passkey' ? input.passkeyCredentialId : undefined,
  });
  return {
    token: createSessionToken(input.user.id, input.method, { deviceId: device.id }),
    expiresAt: new Date(Date.now() + (await sessionMaxAgeSeconds()) * 1000).toISOString(),
    device: { id: device.id, platform: device.platform, name: device.name },
    user: input.user,
    signedInWith: input.method,
    requiresPasswordChange: input.requiresPasswordChange ?? false,
    passwordExpired: input.passwordExpired ?? false,
  };
}
