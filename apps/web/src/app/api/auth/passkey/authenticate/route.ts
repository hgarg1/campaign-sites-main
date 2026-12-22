import { NextRequest, NextResponse } from 'next/server';
import type { AuthenticationResponseJSON } from '@simplewebauthn/types';
import { createSessionToken } from '@/lib/session-auth';
import { sessionMaxAgeSeconds } from '@/lib/security-config';
import {
  CHALLENGE_TTL_SECONDS,
  createPasskeyChallenge,
  getRpConfig,
  verifyPasskeySignIn,
} from '@/lib/passkey-sign-in';
import { PASSKEY_DEVICE_COOKIE, passkeyDeviceCookieOptions, rememberPasskeyDevice } from '@/lib/passkey-device';
import { SESSION_COOKIE } from '@/lib/session-cookie';
import { publishSoon, securityFor } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

/**
 * The web passkey sign-in. The challenge and the checks are in
 * lib/passkey-sign-in, shared with the mobile app; here the challenge travels
 * in a short-lived cookie and the session is set as cookies.
 */
const CHALLENGE_COOKIE = 'passkey_challenge_token';

// GET — generate an authentication challenge (no userId required — discoverable creds)
export async function GET(request: NextRequest) {
  const { rpID } = getRpConfig(request);
  const { options, challengeToken } = await createPasskeyChallenge(rpID);
  const res = NextResponse.json(options);
  res.cookies.set(CHALLENGE_COOKIE, challengeToken, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: CHALLENGE_TTL_SECONDS,
    path: '/',
    secure: process.env.NODE_ENV === 'production',
  });
  return res;
}

// POST — verify assertion and issue session
export async function POST(request: NextRequest) {
  const { rpID, origin } = getRpConfig(request);
  const outcome = await verifyPasskeySignIn({
    response: (await request.json().catch(() => null)) as AuthenticationResponseJSON | null,
    challengeToken: request.cookies.get(CHALLENGE_COOKIE)?.value,
    rpID,
    origins: [origin],
    requireUserVerification: false,
  });
  if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  const user = outcome.user;

  // A passkey session: the only kind an account that requires a passkey accepts.
  const sessionToken = createSessionToken(user.id, 'passkey');

  const res = NextResponse.json({ success: true, redirectTo: '/admin/portal' });
  res.cookies.set(SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: await sessionMaxAgeSeconds(),
    path: '/',
  });
  // Signed in with a passkey, so there is no passkey setup left to send pages to.
  res.cookies.delete('passkey_required');
  // Routing hint for middleware only — never an authorization input.
  res.cookies.set('userRole', user.role, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: await sessionMaxAgeSeconds(),
    path: '/',
  });
  res.cookies.delete(CHALLENGE_COOKIE);
  // This device has a passkey for this account: the sign-in page may point at it next time.
  res.cookies.set(
    PASSKEY_DEVICE_COOKIE,
    rememberPasskeyDevice(request.cookies.get(PASSKEY_DEVICE_COOKIE)?.value, user.email, request.headers),
    passkeyDeviceCookieOptions,
  );
  // The passkey's last use and the last sign-in were stamped (lib/passkey-sign-in): the admin's page
  // for this person shows them, and the passkey lists too when they are a platform admin (those
  // lists show only admins). Not for anyone else (PUSH-12): any account may sign in with a passkey.
  publishSoon(topics.admin.user(user.id), ...securityFor(user.role));
  return res;
}
