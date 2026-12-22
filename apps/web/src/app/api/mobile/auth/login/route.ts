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
 * 'refuse'). Likewise a temporary password, or one past the expiry an admin
 * set: the web sends that person to change it first, and the app cannot, so it
 * gets no session either (password_change_required) rather than a token whose
 * only safeguard would be the app's own good behaviour.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { clientIp } from '@/lib/auth-throttle';
import { checkPasswordSignIn } from '@/lib/password-sign-in';
import { issueMobileSession, readDeviceInput } from '@/lib/mobile-sign-in';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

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
    if (outcome.requiresPasswordChange) {
      return NextResponse.json(
        {
          error: outcome.passwordExpired
            ? 'Your password has expired. Change it at campaign-sites.com, then sign in here with the new one.'
            : 'Your password has to be changed before you can sign in. Change it at campaign-sites.com, then sign in here with the new one.',
          code: 'password_change_required',
        },
        { status: 403 }
      );
    }
    const session = await issueMobileSession({ user: outcome.user, method: 'password', device });
    // The phone is a new device on its devices lists; the sign-in was stamped (lib/password-sign-in),
    // which the admin's user page and list show.
    publishSoon(topics.user(outcome.user.id).devices, topics.admin.user(outcome.user.id));
    return NextResponse.json(session);
  } catch (error) {
    logger.error('Mobile sign-in failed with exception', 'auth', error);
    return NextResponse.json({ error: 'Sign-in failed. Please try again.' }, { status: 500 });
  }
}
