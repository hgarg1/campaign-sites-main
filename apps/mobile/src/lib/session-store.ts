/**
 * The signed-in session as the app keeps it, and the rules for trusting a
 * stored one. Pure, so it is tested without a phone.
 */
import type { MobileSession, SignInMethod, SignedInUser } from '@campaignsites/api-types';

export const SESSION_KEY = 'campaignsites.session';
/** Kept after sign-out: the next sign-in on this phone names it, so the server signs that device out. */
export const DEVICE_KEY = 'campaignsites.deviceId';

export type StoredSession = {
  token: string;
  expiresAt: string;
  deviceId: string;
  user: SignedInUser;
  signedInWith: SignInMethod;
};

export function toStored(session: MobileSession): StoredSession {
  return {
    token: session.token,
    expiresAt: session.expiresAt,
    deviceId: session.device.id,
    user: session.user,
    signedInWith: session.signedInWith,
  };
}

/**
 * A stored session, or null if the value is not one or has expired. Expiry is
 * checked here only to skip a pointless request; the server decides.
 */
export function readStored(raw: string | null, now = Date.now()): StoredSession | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof s.token !== 'string' || !s.token || typeof s.deviceId !== 'string' || typeof s.expiresAt !== 'string') return null;
    if (!s.user || typeof s.user.id !== 'string' || typeof s.user.email !== 'string') return null;
    if (s.signedInWith !== 'password' && s.signedInWith !== 'passkey') return null;
    const expires = Date.parse(s.expiresAt);
    if (!Number.isFinite(expires) || expires <= now) return null;
    return s as StoredSession;
  } catch {
    return null;
  }
}

/** What to tell the person when a sign-in cannot finish in the app. */
export const PASSWORD_CHANGE_MESSAGE =
  'Your password has to be changed before you can sign in. Change it at campaign-sites.com, then sign in here with the new one.';

export const PASSKEY_SETUP_MESSAGE =
  'Your account needs a passkey, and it doesn’t have one yet. Sign in at campaign-sites.com to set one up, then use it here.';
