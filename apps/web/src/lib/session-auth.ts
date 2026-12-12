import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { prisma } from './database';
import { isDatabaseEnabled } from './runtime-config';
import { sessionMaxAgeSeconds } from './security-config';

function decodeBase64Url(input: string) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, 'base64').toString('utf-8');
}

/**
 * How a session was signed in, and where it lives.
 *
 * The token's nonce carries the session's marks, inside the signed payload, so
 * none of them can be added to or removed from an issued token:
 *   - `pk`        signed in with a passkey (no mark: a password)
 *   - `d-<id>`    a mobile app session on MobileDevice <id> (no mark: the web)
 * The marks come before the random part, separated by dots: `pk.d-ckx1.9f3a…`.
 * Tokens issued before a mark existed have fewer of them and read as password,
 * web sessions. A mark this code does not know makes the token invalid.
 */
export type SessionMethod = 'password' | 'passkey';
const PASSKEY_MARK = 'pk';
const DEVICE_MARK = 'd-';
const DEVICE_ID = /^[a-z0-9]{1,64}$/i;

export type SessionOptions = {
  /** The MobileDevice a mobile app session belongs to. Omit for a web session. */
  deviceId?: string;
};

export function createSessionToken(
  userId: string,
  method: SessionMethod = 'password',
  options: SessionOptions = {}
): string {
  const secret = process.env.AUTH_SESSION_SECRET ?? 'dev-session-secret';
  const issuedAt = Date.now();
  const marks: string[] = [];
  if (method === 'passkey') marks.push(PASSKEY_MARK);
  if (options.deviceId !== undefined) {
    if (!DEVICE_ID.test(options.deviceId)) throw new Error('Invalid device id for a session token');
    marks.push(`${DEVICE_MARK}${options.deviceId}`);
  }
  const nonce = [...marks, randomBytes(8).toString('hex')].join('.');
  const payload = `${userId}:${issuedAt}:${nonce}`;
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  return Buffer.from(`${payload}:${signature}`).toString('base64url');
}

/** The marks in a nonce, or null when it carries one this code does not know. */
function readMarks(nonce: string): { method: SessionMethod; deviceId: string | null } | null {
  const parts = nonce.split('.');
  const random = parts.pop();
  if (!random) return null;
  let method: SessionMethod = 'password';
  let deviceId: string | null = null;
  for (const mark of parts) {
    if (mark === PASSKEY_MARK && method === 'password') method = 'passkey';
    else if (mark.startsWith(DEVICE_MARK) && deviceId === null && DEVICE_ID.test(mark.slice(DEVICE_MARK.length))) {
      deviceId = mark.slice(DEVICE_MARK.length);
    } else return null;
  }
  return { method, deviceId };
}

/** How long a session lasts: the same as the session cookie's maxAge. */
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

/** The signed parts of a token, or null when the signature is wrong. No expiry or revocation check. */
type SignedToken = { userId: string; issuedAt: number; method: SessionMethod; deviceId: string | null };

/**
 * When a correctly signed token was issued (ms), or null. Only the signature
 * is checked: use it after parseAndVerifySessionToken has accepted the token,
 * for steps that need a recent sign-in.
 */
export function sessionIssuedAt(token: string): number | null {
  return readSignedToken(token)?.issuedAt ?? null;
}

function readSignedToken(token: string): SignedToken | null {
  const secret = process.env.AUTH_SESSION_SECRET ?? 'dev-session-secret';
  const decoded = decodeBase64Url(token);
  const parts = decoded.split(':');

  if (parts.length !== 4) {
    return null;
  }

  const [userId, issuedAt, nonce, signature] = parts;
  if (!userId || !issuedAt || !nonce || !signature) {
    return null;
  }

  const payload = `${userId}:${issuedAt}:${nonce}`;
  const expectedSignature = createHmac('sha256', secret).update(payload).digest('hex');

  const expectedBuffer = Buffer.from(expectedSignature, 'hex');
  const actualBuffer = Buffer.from(signature, 'hex');

  if (
    expectedBuffer.length !== actualBuffer.length ||
    !timingSafeEqual(expectedBuffer, actualBuffer)
  ) {
    return null;
  }

  const issued = Number(issuedAt);
  const marks = readMarks(nonce);
  if (!marks || !Number.isFinite(issued)) return null;
  return { userId, issuedAt: issued, ...marks };
}

/**
 * The user a session token belongs to, or null when the token is not valid.
 *
 * A token is valid when its signature checks, it is younger than a sign-in lasts
 * (an admin setting, lib/security-config; SESSION_MAX_AGE_SECONDS by default) (the cookie's lifetime used to be the only limit, so a copied token never
 * expired), and it was issued no earlier than the account's last password
 * change: changing or resetting a password signs out every other session. The
 * change-password route hands the device that made the change a fresh token.
 * A suspended or deleted account has no valid sessions: suspending or deleting
 * someone signs them out everywhere at once. Suspending also marks the moment
 * (User.sessionsRevokedAt), so reinstating the account doesn't bring back a
 * sign-in from before: they sign in again.
 *
 * An account that requires a passkey (User.requirePasskey) and has an active one
 * accepts passkey sessions only: a password session, including one from before
 * the requirement was switched on, is not valid. With no active passkey the
 * requirement cannot be met yet, so a password session stays valid; the login
 * route then sends the person to set one up (middleware's passkey_required
 * redirect). That is how a new admin, or one whose lost passkey was revoked,
 * gets a passkey without being locked out.
 *
 * A mobile app session (one with a device mark) is valid only while its
 * MobileDevice belongs to the same user and has not been signed out: signing a
 * phone out ends its session on the next request, not when the token expires.
 * Which channel a session may arrive by (the web's cookie, the app's
 * Authorization header) is checked by lib/request-session.
 *
 * The revocation checks read the database, and fail closed if they cannot.
 */
export type VerifiedSession = { userId: string; method: SessionMethod; deviceId: string | null };

/** How often a device's lastSeenAt is written, at most. */
const DEVICE_SEEN_INTERVAL_MS = 5 * 60_000;

export async function parseAndVerifySessionToken(
  token: string,
  now = Date.now()
): Promise<VerifiedSession | null> {
  const signed = readSignedToken(token);
  if (!signed) return null;
  // How long a sign-in lasts is an admin setting (System Settings → Security); this constant is its default.
  const maxAge = isDatabaseEnabled() ? await sessionMaxAgeSeconds() : SESSION_MAX_AGE_SECONDS;
  if (signed.issuedAt > now + 60_000 || now - signed.issuedAt > maxAge * 1000) return null;
  const session: VerifiedSession = { userId: signed.userId, method: signed.method, deviceId: signed.deviceId };
  if (!isDatabaseEnabled()) return session;

  try {
    const user = await prisma.user.findUnique({
      where: { id: signed.userId },
      select: { passwordChangedAt: true, sessionsRevokedAt: true, deletedAt: true, suspendedAt: true, requirePasskey: true },
    });
    if (!user || user.deletedAt || user.suspendedAt) return null;
    if (user.passwordChangedAt && signed.issuedAt < user.passwordChangedAt.getTime()) return null;
    if (user.sessionsRevokedAt && signed.issuedAt <= user.sessionsRevokedAt.getTime()) return null;
    if (user.requirePasskey && signed.method !== 'passkey' && (await activePasskeyCount(signed.userId)) > 0) return null;
    if (signed.deviceId && !(await deviceIsActive(signed.userId, signed.deviceId, now))) return null;
    return session;
  } catch {
    return null;
  }
}

/** Whether a mobile session's device is the user's and still signed in. Notes when it was last seen. */
async function deviceIsActive(userId: string, deviceId: string, now: number): Promise<boolean> {
  const device = await prisma.mobileDevice.findFirst({
    where: { id: deviceId, userId, revokedAt: null },
    select: { lastSeenAt: true },
  });
  if (!device) return false;
  const cutoff = new Date(now - DEVICE_SEEN_INTERVAL_MS);
  if (!device.lastSeenAt || device.lastSeenAt < cutoff) {
    // Conditional, so a burst of requests writes once; best effort, so a failed
    // write never signs anyone out.
    await prisma.mobileDevice
      .updateMany({
        where: { id: deviceId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: cutoff } }] },
        data: { lastSeenAt: new Date(now) },
      })
      .catch(() => undefined);
  }
  return true;
}

/** Passkeys the user can sign in with (not revoked). */
export async function activePasskeyCount(userId: string): Promise<number> {
  return prisma.passkeyCredential.count({ where: { userId, revokedAt: null } });
}

/**
 * The signed-in user's id, email, name and role, for a session already verified
 * (lib/request-session). Null for an account that is gone or suspended.
 */
export async function getSessionUser(userId: string) {
  if (!isDatabaseEnabled()) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, role: true, deletedAt: true, suspendedAt: true },
  });
  if (!user || user.deletedAt || user.suspendedAt) return null;
  const { deletedAt, suspendedAt, ...safeUser } = user;
  return safeUser;
}
