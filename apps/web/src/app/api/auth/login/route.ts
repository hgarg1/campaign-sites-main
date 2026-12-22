import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { sessionMaxAgeSeconds } from '@/lib/security-config';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { createSessionToken } from '@/lib/session-auth';
import { clientIp } from '@/lib/auth-throttle';
import { checkPasswordSignIn } from '@/lib/password-sign-in';
import { SESSION_COOKIE } from '@/lib/session-cookie';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * The web sign-in. The checks (attempt limit, one answer for every failure,
 * the "use your passkey" refusal, the last-sign-in stamp) are in
 * lib/password-sign-in, shared with the mobile app's sign-in; this route sets
 * the cookies.
 */
export async function POST(request: NextRequest) {
  try {
    if (!isDatabaseEnabled()) {
      logger.warn(
        'Login endpoint blocked because database access is disabled in this environment',
        'auth'
      );
      return NextResponse.json({ error: 'Login is temporarily unavailable.' }, { status: 503 });
    }

    const body = ((await request.json().catch(() => null)) ?? {}) as { email?: unknown; password?: unknown };
    const outcome = await checkPasswordSignIn({ email: body.email, password: body.password, ip: clientIp(request.headers) });
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error, ...(outcome.code ? { code: outcome.code } : {}) },
        {
          status: outcome.status,
          ...(outcome.retryAfterSeconds ? { headers: { 'retry-after': String(outcome.retryAfterSeconds) } } : {}),
        }
      );
    }
    const { user, needsPasskeySetup: needsPasskey } = outcome;
    // A temporary or expired password (an admin setting can make passwords expire) must be changed first.
    const mustChange = outcome.requiresPasswordChange;
    const maxAge = await sessionMaxAgeSeconds();

    const response = NextResponse.json({
      success: true,
      message: 'Logged in successfully.',
      requiresPasswordChange: mustChange,
      passwordExpired: outcome.passwordExpired,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    });

    try {
      const sessionToken = createSessionToken(user.id);
      response.cookies.set(SESSION_COOKIE, sessionToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge,
      });
    } catch (err) {
      logger.error('Failed to set session cookie', 'auth', err);
      throw err;
    }

    try {
      // Routing hint for middleware only — never an authorization input.
      // httpOnly so it cannot be forged from client script; the authoritative
      // role check happens server-side in the admin layout and every API route.
      response.cookies.set('userRole', user.role, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge,
      });
    } catch (err) {
      logger.error('Failed to set userRole cookie', 'auth', err);
    }

    // Requires a passkey but has none yet: send every admin page to passkey setup.
    if (needsPasskey) {
      try {
        response.cookies.set('passkey_required', '1', {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge,
        });
      } catch (err) {
        logger.error('Failed to set passkey_required cookie', 'auth', err);
      }
    } else {
      try {
        response.cookies.delete('passkey_required');
      } catch (err) {
        logger.error('Failed to delete passkey_required cookie', 'auth', err);
      }
    }

    // A temporary or expired password: flag it, and middleware sends every page to /change-password.
    if (mustChange) {
      try {
        response.cookies.set('password_change_required', '1', {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge,
        });
      } catch (err) {
        logger.error('Failed to set password_change_required cookie', 'auth', err);
      }
    } else {
      try {
        response.cookies.delete('password_change_required');
      } catch (err) {
        logger.error('Failed to delete password_change_required cookie', 'auth', err);
      }
    }

    // The sign-in was stamped (lib/password-sign-in): the admin's page for this person shows it.
    // Not the user list: every sign-in on the platform would reload every open list.
    // A web session is a cookie, with no row any devices list shows.
    publishSoon(topics.admin.user(user.id));
    return response;
  } catch (error) {
    logger.error('Login request failed with exception', 'auth', error, {
      timestamp: new Date().toISOString(),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return NextResponse.json({ error: 'Login failed. Please try again.' }, { status: 500 });
  }
}
