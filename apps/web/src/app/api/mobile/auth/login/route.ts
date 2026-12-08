/**
 * POST /api/mobile/auth/login: the mobile app signs in with an email and password.
 *
 * The same checks as the web sign-in (lib/password-sign-in): the same attempt
 * limit, the same answer for every kind of failure, the same "use your passkey"
 * refusal and the same last-sign-in stamp. On success the phone is recorded as a
 * MobileDevice and the app gets a session token bound to it, to send as
 * `Authorization: Bearer`. No cookie is set.
 *
 * An account that requires a passkey but has none yet is sent to passkey setup on
 * the web; the app cannot do that step, so it gets no session (passkeySetup:
 * 'refuse').
 */

import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { clientIp } from '@/lib/auth-throttle';
import { checkPasswordSignIn } from '@/lib/password-sign-in';
import { issueMobileSession, readDeviceInput } from '@/lib/mobile-sign-in';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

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

    const outcome = await checkPasswordSignIn({
      email: body.email,
      password: body.password,
      ip: clientIp(request.headers),
      passkeySetup: 'refuse',
    });
    if (!outcome.ok) {
      const headers = outcome.retryAfterSeconds ? { 'retry-after': String(outcome.retryAfterSeconds) } : undefined;
      return NextResponse.json(
        { error: outcome.code === 'passkey_required' ? 'This account signs in with a passkey.' : outcome.error, code: outcome.code },
        { status: outcome.status, headers }
      );
    }
    return NextResponse.json(
      await issueMobileSession({
        user: outcome.user,
        method: 'password',
        device,
        requiresPasswordChange: outcome.requiresPasswordChange,
        passwordExpired: outcome.passwordExpired,
      })
    );
  } catch (error) {
    logger.error('Mobile sign-in failed with exception', 'auth', error);
    return NextResponse.json({ error: 'Sign-in failed. Please try again.' }, { status: 500 });
  }
}
