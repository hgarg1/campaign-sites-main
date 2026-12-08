import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { prisma } from './database';
import { isDatabaseEnabled } from './runtime-config';

function decodeBase64Url(input: string) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, 'base64').toString('utf-8');
}

/**
 * How a session was signed in. A passkey session's nonce carries PASSKEY_NONCE_PREFIX;
 * the nonce is inside the signed payload, so the mark cannot be added to a password
 * session's token. Tokens issued before the mark existed read as password sessions.
 */
export type SessionMethod = 'password' | 'passkey';
const PASSKEY_NONCE_PREFIX = 'pk.';

export function createSessionToken(userId: string, method: SessionMethod = 'password'): string {
  const secret = process.env.AUTH_SESSION_SECRET ?? 'dev-session-secret';
  const issuedAt = Date.now();
  const nonce = `${method === 'passkey' ? PASSKEY_NONCE_PREFIX : ''}${randomBytes(8).toString('hex')}`;
  const payload = `${userId}:${issuedAt}:${nonce}`;
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  return Buffer.from(`${payload}:${signature}`).toString('base64url');
}

/** How long a session lasts: the same as the session cookie's maxAge. */
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

/** The signed parts of a token, or null when the signature is wrong. No expiry or revocation check. */
function readSignedToken(token: string): { userId: string; issuedAt: number; method: SessionMethod } | null {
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
  const method: SessionMethod = nonce.startsWith(PASSKEY_NONCE_PREFIX) ? 'passkey' : 'password';
  return Number.isFinite(issued) ? { userId, issuedAt: issued, method } : null;
}

/**
 * The user a session token belongs to, or null when the token is not valid.
 *
 * A token is valid when its signature checks, it is under SESSION_MAX_AGE_SECONDS
 * old (the cookie's lifetime used to be the only limit, so a copied token never
 * expired), and it was issued no earlier than the account's last password
 * change: changing or resetting a password signs out every other session. The
 * change-password route hands the device that made the change a fresh token.
 * A suspended or deleted account has no valid sessions: suspending or deleting
 * someone signs them out everywhere at once.
 *
 * An account that requires a passkey (User.requirePasskey) and has an active one
 * accepts passkey sessions only: a password session, including one from before
 * the requirement was switched on, is not valid. With no active passkey the
 * requirement cannot be met yet, so a password session stays valid; the login
 * route then sends the person to set one up (middleware's passkey_required
 * redirect). That is how a new admin, or one whose lost passkey was revoked,
 * gets a passkey without being locked out.
 *
 * The revocation check reads the user, and fails closed if it cannot.
 */
export async function parseAndVerifySessionToken(
  token: string,
  now = Date.now()
): Promise<{ userId: string; method: SessionMethod } | null> {
  const signed = readSignedToken(token);
  if (!signed) return null;
  if (signed.issuedAt > now + 60_000 || now - signed.issuedAt > SESSION_MAX_AGE_SECONDS * 1000) return null;
  const session = { userId: signed.userId, method: signed.method };
  if (!isDatabaseEnabled()) return session;

  try {
    const user = await prisma.user.findUnique({
      where: { id: signed.userId },
      select: { passwordChangedAt: true, deletedAt: true, suspendedAt: true, requirePasskey: true },
    });
    if (!user || user.deletedAt || user.suspendedAt) return null;
    if (user.passwordChangedAt && signed.issuedAt < user.passwordChangedAt.getTime()) return null;
    if (user.requirePasskey && signed.method !== 'passkey' && (await activePasskeyCount(signed.userId)) > 0) return null;
    return session;
  } catch {
    return null;
  }
}

/** Passkeys the user can sign in with (not revoked). */
export async function activePasskeyCount(userId: string): Promise<number> {
  return prisma.passkeyCredential.count({ where: { userId, revokedAt: null } });
}

/** Read and verify the session cookie from a request. Returns { userId, method } or null. */
export async function verifySession(request: NextRequest): Promise<{ userId: string; method: SessionMethod } | null> {
  const token = request.cookies.get('campaignsites_session')?.value;
  if (!token) return null;
  return parseAndVerifySessionToken(token);
}

export async function getSessionUserFromToken(sessionToken?: string) {
  if (!sessionToken || !isDatabaseEnabled()) {
    return null;
  }

  const parsed = await parseAndVerifySessionToken(sessionToken);
  if (!parsed?.userId) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: parsed.userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      deletedAt: true,
      suspendedAt: true,
    },
  });

  // A validly-signed token outlives the account it refers to, so suspension and
  // deletion have to be enforced here rather than only at login.
  if (!user || user.deletedAt || user.suspendedAt) {
    return null;
  }

  const { deletedAt, suspendedAt, ...safeUser } = user;
  return safeUser;
}
