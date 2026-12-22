/**
 * The mobile app signs in with a passkey.
 *
 * GET  /api/mobile/auth/passkey — a challenge: the WebAuthn options, and a signed
 *      challengeToken the app sends back with the answer (the app has no cookie).
 * POST /api/mobile/auth/passkey — { challengeToken, response, device }: the
 *      passkey's answer. On success the phone is recorded and the app gets a
 *      device-bound passkey session (lib/mobile-sign-in).
 *
 * The checks are the web's (lib/passkey-sign-in), with one more: the app must
 * have verified the person (biometrics or the phone's code), which native
 * passkeys always do.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { AuthenticationResponseJSON } from '@simplewebauthn/types';
import type { PasskeyChallenge } from '@campaignsites/api-types';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { createPasskeyChallenge, getRpConfig, verifyPasskeySignIn } from '@/lib/passkey-sign-in';
import { issueMobileSession, readDeviceInput } from '@/lib/mobile-sign-in';
import { androidPasskeyOrigins } from '@/lib/mobile-app-links';
import { logger } from '@/lib/logger';
import { publishSoon, securityFor } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { rpID } = getRpConfig(request);
  return NextResponse.json((await createPasskeyChallenge(rpID)) satisfies PasskeyChallenge);
}

export async function POST(request: NextRequest) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 });
  }
  try {
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const device = readDeviceInput(body.device);
    if (!device) {
      return NextResponse.json({ error: 'The app must say which platform it runs on.', code: 'device_required' }, { status: 400 });
    }

    const { rpID, origin } = getRpConfig(request);
    const outcome = await verifyPasskeySignIn({
      response: (body.response ?? null) as AuthenticationResponseJSON | null,
      challengeToken: typeof body.challengeToken === 'string' ? body.challengeToken : null,
      rpID,
      // iOS answers with the web origin; Android with its signing certificate's hash.
      origins: [origin, ...androidPasskeyOrigins()],
      requireUserVerification: true,
    });
    if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status });

    const { requirePasskey: _requirePasskey, ...user } = outcome.user;
    const session = await issueMobileSession({ user, method: 'passkey', device, passkeyCredentialId: outcome.credentialId });
    // The phone is a new device on its devices lists; the passkey's last use and the sign-in were
    // stamped (lib/passkey-sign-in), which the admin's user page shows, and the passkey lists too for a
    // platform admin (they show only admins; PUSH-12: any account may sign in with a passkey).
    publishSoon(topics.user(user.id).devices, topics.admin.user(user.id), ...securityFor(user.role));
    return NextResponse.json(session);
  } catch (error) {
    logger.error('Mobile passkey sign-in failed with exception', 'auth', error);
    return NextResponse.json({ error: 'Sign-in failed. Please try again.' }, { status: 500 });
  }
}
