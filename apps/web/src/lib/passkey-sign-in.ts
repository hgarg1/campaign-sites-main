/**
 * Signing in with a passkey: the challenge and the checks the web
 * (/api/auth/passkey/authenticate) and the mobile app (/api/mobile/auth/passkey)
 * share. The routes differ only in how the challenge travels (a cookie on the
 * web, the response body in the app) and what they hand back (a cookie, or a
 * device-bound token).
 *
 * The challenge is a signed, timestamped token, so no server storage is needed:
 * it is good for CHALLENGE_TTL_SECONDS. Credentials are discoverable, so the
 * challenge names no user; the credential that answers it does.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON } from '@simplewebauthn/types';
import { prisma } from './database';
import { recordLastLogin } from './last-login';
import type { SignedInUser } from './password-sign-in';

export const CHALLENGE_TTL_SECONDS = 300;

function secret() {
  return process.env.AUTH_SESSION_SECRET ?? 'dev-session-secret';
}

/** The relying party ID and expected web origin, from the request's host (localhost, previews, production). */
export function getRpConfig(request: Pick<NextRequest, 'headers'>) {
  const host = request.headers.get('host') ?? 'localhost';
  const proto = request.headers.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  const rpID = host.split(':')[0];
  const origin = process.env.NEXT_PUBLIC_ORIGIN ?? `${proto}://${host}`;
  return { rpID, origin };
}

export function encodeChallengeToken(challenge: string, now = Date.now()): string {
  const payload = `${challenge}:${Math.floor(now / 1000)}`;
  const sig = createHmac('sha256', secret()).update(payload).digest('base64url');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

/** The challenge in a token, or null when the token is forged or older than CHALLENGE_TTL_SECONDS. */
export function decodeChallengeToken(token: string, now = Date.now()): string | null {
  try {
    const raw = Buffer.from(token, 'base64url').toString('utf8');
    const lastColon = raw.lastIndexOf(':');
    const secondLastColon = raw.lastIndexOf(':', lastColon - 1);
    if (lastColon < 0 || secondLastColon < 0) return null;
    const payload = raw.substring(0, lastColon);
    const sig = raw.substring(lastColon + 1);
    const ts = parseInt(raw.substring(secondLastColon + 1, lastColon), 10);
    if (isNaN(ts) || Math.floor(now / 1000) - ts > CHALLENGE_TTL_SECONDS) return null;
    const expected = createHmac('sha256', secret()).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return payload.substring(0, secondLastColon);
  } catch {
    return null;
  }
}

/** Options for a discoverable-credential sign-in, and the signed challenge to send back with the answer. */
export async function createPasskeyChallenge(rpID: string) {
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'preferred',
    allowCredentials: [],
  });
  return { options, challengeToken: encodeChallengeToken(options.challenge) };
}

export type PasskeySignIn =
  /** credentialId: the PasskeyCredential row that answered (MOB-27 records it on the app's device). */
  | { ok: true; user: SignedInUser & { requirePasskey: boolean }; credentialId: string }
  | { ok: false; status: 400 | 401; error: string };

const UNKNOWN = { ok: false, status: 401, error: 'Credential not found or revoked' } as const;

/**
 * Check a passkey's answer to a challenge. On success the credential's counter
 * and last use are updated and the user's last sign-in is stamped.
 */
export async function verifyPasskeySignIn(input: {
  response: AuthenticationResponseJSON | null;
  challengeToken: string | null | undefined;
  rpID: string;
  origins: string[];
  /** The app always verifies the person (biometrics or the phone's code); the web may not. */
  requireUserVerification: boolean;
}): Promise<PasskeySignIn> {
  if (!input.challengeToken) return { ok: false, status: 400, error: 'Missing challenge — please try again' };
  const expectedChallenge = decodeChallengeToken(input.challengeToken);
  if (!expectedChallenge) return { ok: false, status: 400, error: 'Challenge expired — please try again' };
  const result = await verifyPasskeyAssertion({ ...input, expectedChallenge });
  if (result.ok) await recordLastLogin(result.user.id);
  return result;
}

/**
 * The WebAuthn check alone, shared by sign-in and the admin workspace's
 * step-up (MOB-28): the credential exists, isn't revoked, its account is
 * neither suspended nor deleted, and it signed `expectedChallenge` for this
 * relying party and origin. On success its counter and last use are updated;
 * nothing else (sign-in stamps the last sign-in itself).
 */
export async function verifyPasskeyAssertion(input: {
  response: AuthenticationResponseJSON | null;
  expectedChallenge: string;
  rpID: string;
  origins: string[];
  requireUserVerification: boolean;
}): Promise<PasskeySignIn> {
  const { expectedChallenge } = input;
  const response = input.response;
  if (!response || typeof response.rawId !== 'string') return { ok: false, status: 400, error: 'Invalid body' };

  const stored = await prisma.passkeyCredential.findUnique({
    where: { credentialId: Buffer.from(response.rawId, 'base64url') },
    include: {
      user: {
        select: { id: true, name: true, email: true, role: true, requirePasskey: true, deletedAt: true, suspendedAt: true },
      },
    },
  });
  if (!stored || stored.revokedAt) return UNKNOWN;
  // Same answer as an unknown credential, so the account's state is not disclosed.
  if (stored.user.deletedAt || stored.user.suspendedAt) return UNKNOWN;

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: input.origins,
      expectedRPID: input.rpID,
      credential: {
        id: Buffer.from(stored.credentialId).toString('base64url'),
        publicKey: new Uint8Array(stored.publicKey),
        counter: stored.counter,
        transports: stored.transports as AuthenticatorTransport[],
      },
      requireUserVerification: input.requireUserVerification,
    });
  } catch (err) {
    return { ok: false, status: 401, error: err instanceof Error ? err.message : 'Verification failed' };
  }
  if (!verification.verified) return { ok: false, status: 401, error: 'Verification failed' };

  await prisma.passkeyCredential.update({
    where: { id: stored.id },
    data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() },
  });

  const { id, name, email, role, requirePasskey } = stored.user;
  return { ok: true, user: { id, name, email, role, requirePasskey }, credentialId: stored.id };
}
