/**
 * Signing in with an email and password: the checks the web sign-in
 * (/api/auth/login) and the mobile app's (/api/mobile/auth/login) share, so the
 * two cannot drift. The routes only turn the outcome into a response: the web
 * sets cookies, the app gets a token.
 *
 * - Guessing is limited per email and per address (lib/auth-throttle). Both
 *   routes count against the same limit, so the app is not a way around it.
 * - An unknown email, a wrong password and a suspended or deleted account all
 *   get the same answer, in about the same time: the password is checked
 *   against a stand-in hash when there is no live account to check it against.
 * - Over-long input is refused before any pattern or hash runs (the email
 *   pattern backtracks on crafted input; scrypt's cost grows with length).
 * - An account that requires a passkey and has one is refused, after the
 *   password is checked, so the refusal tells nothing to someone without it.
 * - Success clears the failures and stamps the last sign-in.
 */

import { prisma } from './database';
import { hashPassword, verifyPassword } from './password-hash';
import { logger } from './logger';
import { activePasskeyCount } from './session-auth';
import { checkThrottle, clearFailures, recordFailure, retryMessage } from './auth-throttle';
import { recordLastLogin } from './last-login';
import { passwordExpired } from './security-config';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The longest address that can exist (RFC 5321), and a generous cap on passwords. */
const MAX_EMAIL = 254;
const MAX_PASSWORD = 1024;

/** A hash of a random password, made once, so a missing account costs the same scrypt as a real one. */
let standInHash: Promise<string> | null = null;
function standIn(): Promise<string> {
  standInHash ??= Promise.resolve()
    .then(() => hashPassword(`stand-in:${Math.random()}:${Date.now()}`))
    .catch((error) => {
      standInHash = null;
      throw error;
    });
  return standInHash;
}

export type SignedInUser = { id: string; name: string | null; email: string; role: string };

export type PasswordSignIn =
  | {
      ok: true;
      user: SignedInUser;
      /** Requires a passkey but has none yet: the session must go to passkey setup. */
      needsPasskeySetup: boolean;
      /** Has never changed the password it was given, or it has expired: it must be changed first. */
      requiresPasswordChange: boolean;
      /** The password is older than the admin setting allows. */
      passwordExpired: boolean;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 429;
      error: string;
      code?: 'throttled' | 'passkey_required' | 'passkey_setup_required';
      retryAfterSeconds?: number;
    };

const INVALID = { ok: false, status: 401, error: 'Invalid email or password.' } as const;

function masked(email: string) {
  return `${email.split('@')[0]}@***`;
}

export async function checkPasswordSignIn(input: {
  email?: unknown;
  password?: unknown;
  ip: string | null;
  /**
   * The web can send a session to passkey setup; the app cannot. With 'refuse',
   * an account that requires a passkey and has none gets no session (and no
   * last-sign-in stamp) until it sets one up on the web.
   */
  passkeySetup?: 'allow' | 'refuse';
}): Promise<PasswordSignIn> {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const password = typeof input.password === 'string' ? input.password.trim() : '';

  if (!email || !password) {
    logger.warn('Login attempt with missing credentials', 'auth', { email: email ? '***' : 'missing', hasPassword: !!password });
    return { ok: false, status: 400, error: 'Email and password are required.' };
  }
  if (email.length > MAX_EMAIL || password.length > MAX_PASSWORD || !EMAIL_REGEX.test(email)) {
    logger.warn('Login attempt with invalid email format', 'auth', { email: masked(email) });
    return { ok: false, status: 400, error: 'Please enter a valid email address.' };
  }

  const throttle = await checkThrottle('login', email, input.ip);
  if (throttle.limited) {
    logger.warn('Login refused: too many failed attempts', 'auth', { email: masked(email) });
    return {
      ok: false,
      status: 429,
      error: retryMessage(throttle.retryAfterSeconds),
      code: 'throttled',
      retryAfterSeconds: throttle.retryAfterSeconds,
    };
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
      passwordChangedAt: true,
      requirePasskey: true,
      deletedAt: true,
      suspendedAt: true,
    },
  });

  if (!user || user.deletedAt || user.suspendedAt) {
    // The same work as a real check, so the time taken says nothing about the account.
    await standIn()
      .then((hash) => verifyPassword(password, hash))
      .catch(() => false);
    logger.warn(user ? 'Login attempt on suspended or deleted account' : 'Login attempt with non-existent email', 'auth', {
      ...(user ? { userId: user.id, suspended: Boolean(user.suspendedAt) } : { email: masked(email) }),
      timestamp: new Date().toISOString(),
    });
    await recordFailure('login', email, input.ip);
    return INVALID;
  }

  if (!(await verifyPassword(password, user.passwordHash))) {
    logger.warn('Login attempt with incorrect password', 'auth', {
      userId: user.id,
      email: masked(user.email),
      timestamp: new Date().toISOString(),
    });
    await recordFailure('login', email, input.ip);
    return INVALID;
  }

  const passkeys = user.requirePasskey ? await activePasskeyCount(user.id) : 0;
  if (user.requirePasskey && passkeys > 0) {
    logger.info('Password sign-in refused: account requires a passkey', 'auth', { userId: user.id });
    await clearFailures('login', email, input.ip);
    return {
      ok: false,
      status: 403,
      error: 'This account signs in with a passkey. Use “Sign in with Passkey” below instead.',
      code: 'passkey_required',
    };
  }

  const needsPasskeySetup = user.requirePasskey === true && passkeys === 0;
  if (needsPasskeySetup && input.passkeySetup === 'refuse') {
    await clearFailures('login', email, input.ip);
    return {
      ok: false,
      status: 403,
      error: 'This account needs a passkey. Set one up on the website first, then sign in with it.',
      code: 'passkey_setup_required',
    };
  }

  await clearFailures('login', email, input.ip);
  await recordLastLogin(user.id);
  logger.info('User logged in successfully', 'auth', {
    userId: user.id,
    email: masked(user.email),
    timestamp: new Date().toISOString(),
  });

  const expired = user.passwordChangedAt !== null && (await passwordExpired(user.passwordChangedAt));
  return {
    ok: true,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    needsPasskeySetup,
    requiresPasswordChange: user.passwordChangedAt === null || expired,
    passwordExpired: expired,
  };
}
