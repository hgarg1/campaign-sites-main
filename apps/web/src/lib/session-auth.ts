import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { prisma } from './database';
import { isDatabaseEnabled } from './runtime-config';

function decodeBase64Url(input: string) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, 'base64').toString('utf-8');
}

export function createSessionToken(userId: string): string {
  const secret = process.env.AUTH_SESSION_SECRET ?? 'dev-session-secret';
  const issuedAt = Date.now();
  const nonce = randomBytes(8).toString('hex');
  const payload = `${userId}:${issuedAt}:${nonce}`;
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  return Buffer.from(`${payload}:${signature}`).toString('base64url');
}

/** How long a session lasts: the same as the session cookie's maxAge. */
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

/** The signed parts of a token, or null when the signature is wrong. No expiry or revocation check. */
function readSignedToken(token: string): { userId: string; issuedAt: number } | null {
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
  return Number.isFinite(issued) ? { userId, issuedAt: issued } : null;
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
 * The revocation check reads the user, and fails closed if it cannot.
 */
export async function parseAndVerifySessionToken(token: string, now = Date.now()): Promise<{ userId: string } | null> {
  const signed = readSignedToken(token);
  if (!signed) return null;
  if (signed.issuedAt > now + 60_000 || now - signed.issuedAt > SESSION_MAX_AGE_SECONDS * 1000) return null;
  if (!isDatabaseEnabled()) return { userId: signed.userId };

  try {
    const user = await prisma.user.findUnique({
      where: { id: signed.userId },
      select: { passwordChangedAt: true, deletedAt: true, suspendedAt: true },
    });
    if (!user || user.deletedAt || user.suspendedAt) return null;
    if (user.passwordChangedAt && signed.issuedAt < user.passwordChangedAt.getTime()) return null;
    return { userId: signed.userId };
  } catch {
    return null;
  }
}

/** Read and verify the session cookie from a request. Returns { userId } or null. */
export async function verifySession(request: NextRequest): Promise<{ userId: string } | null> {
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
