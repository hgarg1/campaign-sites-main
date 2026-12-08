import { NextRequest, NextResponse } from 'next/server';
import { passwordExpired, sessionMaxAgeSeconds } from '@/lib/security-config';
import { prisma } from '@/lib/database';
import { verifyPassword } from '../../../../lib/password-hash';
import { logger } from '../../../../lib/logger';
import { isDatabaseEnabled } from '../../../../lib/runtime-config';
import { activePasskeyCount, createSessionToken } from '../../../../lib/session-auth';
import { checkThrottle, clearFailures, clientIp, recordFailure, retryMessage } from '../../../../lib/auth-throttle';
import { recordLastLogin } from '../../../../lib/last-login';
import { SESSION_COOKIE } from '@/lib/session-cookie';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: NextRequest) {
  try {
    if (!isDatabaseEnabled()) {
      logger.warn(
        'Login endpoint blocked because database access is disabled in this environment',
        'auth'
      );
      return NextResponse.json({ error: 'Login is temporarily unavailable.' }, { status: 503 });
    }

    const body = (await request.json()) as { email?: string; password?: string };

    const email = body.email?.trim().toLowerCase();
    const password = body.password?.trim();

    if (!email || !password) {
      logger.warn('Login attempt with missing credentials', 'auth', {
        email: email ? '***' : 'missing',
        hasPassword: !!password,
      });
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    if (!EMAIL_REGEX.test(email)) {
      logger.warn('Login attempt with invalid email format', 'auth', {
        email: email ? email.split('@')[0] + '@***' : '***',
      });
      return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
    }

    // Guessing is limited per email, whether or not it has an account (lib/auth-throttle).
    const ip = clientIp(request.headers);
    const throttle = await checkThrottle('login', email, ip);
    if (throttle.limited) {
      logger.warn('Login refused: too many failed attempts', 'auth', { email: email.split('@')[0] + '@***' });
      return NextResponse.json(
        { error: retryMessage(throttle.retryAfterSeconds), code: 'throttled' },
        { status: 429, headers: { 'retry-after': String(throttle.retryAfterSeconds) } },
      );
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        passwordHash: true,
        requirePasskey: true,
        deletedAt: true,
        suspendedAt: true,
      },
    });

    if (user && (user.deletedAt || user.suspendedAt)) {
      logger.warn('Login attempt on suspended or deleted account', 'auth', {
        userId: user.id,
        suspended: Boolean(user.suspendedAt),
        timestamp: new Date().toISOString(),
      });
      // Same message and status as a bad password — do not disclose account state.
      await recordFailure('login', email, ip);
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    if (!user) {
      logger.warn('Login attempt with non-existent email', 'auth', {
        email: email.split('@')[0] + '@***',
        timestamp: new Date().toISOString(),
      });
      await recordFailure('login', email, ip);
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    // Fetch passwordChangedAt separately to handle cases where schema migration hasn't run yet
    let passwordChangedAt: any = null;
    try {
      const userWithPasswordChangedAt = await prisma.user.findUnique({
        where: { email },
        select: { passwordChangedAt: true },
      });
      passwordChangedAt = userWithPasswordChangedAt?.passwordChangedAt;
    } catch (err) {
      // Column doesn't exist in schema yet - migration not applied
      logger.warn('passwordChangedAt column not available', 'auth', {
        error: err instanceof Error ? err.message : String(err),
      });
      passwordChangedAt = new Date(); // Default to changed, to allow login
    }

    const validPassword = await verifyPassword(password, user.passwordHash);

    if (!validPassword) {
      logger.warn('Login attempt with incorrect password', 'auth', {
        userId: user.id,
        email: user.email.split('@')[0] + '@***',
        timestamp: new Date().toISOString(),
      });
      await recordFailure('login', email, ip);
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    // An account that requires a passkey and has one signs in with it, not its
    // password (lib/session-auth refuses password sessions for it too). Checked
    // after the password, so the answer says nothing about an account to someone
    // who does not know its password. With no active passkey yet, the password
    // still works and the session is sent to passkey setup below.
    const passkeys = user.requirePasskey ? await activePasskeyCount(user.id) : 0;
    if (user.requirePasskey && passkeys > 0) {
      logger.info('Password sign-in refused: account requires a passkey', 'auth', { userId: user.id });
      await clearFailures('login', email, ip);
      return NextResponse.json(
        { error: 'This account signs in with a passkey. Use “Sign in with Passkey” below instead.', code: 'passkey_required' },
        { status: 403 }
      );
    }

    await clearFailures('login', email, ip);
    await recordLastLogin(user.id);
    logger.info('User logged in successfully', 'auth', {
      userId: user.id,
      email: user.email.split('@')[0] + '@***',
      name: user.name,
      timestamp: new Date().toISOString(),
    });

    // An admin setting can make passwords expire; an expired one must be changed before anything else.
    const expired = passwordChangedAt !== null && (await passwordExpired(new Date(passwordChangedAt)));
    const mustChange = passwordChangedAt === null || expired;
    const response = NextResponse.json({
      success: true,
      message: 'Logged in successfully.',
      requiresPasswordChange: mustChange,
      passwordExpired: expired,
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
        maxAge: await sessionMaxAgeSeconds(),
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
        maxAge: await sessionMaxAgeSeconds(),
      });
    } catch (err) {
      logger.error('Failed to set userRole cookie', 'auth', err);
    }

    // Requires a passkey but has none yet: send every admin page to passkey setup.
    const needsPasskey = user.requirePasskey === true && passkeys === 0;
    if (needsPasskey) {
      try {
        response.cookies.set('passkey_required', '1', {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge: await sessionMaxAgeSeconds(),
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
          maxAge: await sessionMaxAgeSeconds(),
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

    return response;
  } catch (error) {
    logger.error('Login request failed with exception', 'auth', error, {
      timestamp: new Date().toISOString(),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return NextResponse.json({ error: 'Login failed. Please try again.' }, { status: 500 });
  }
}
