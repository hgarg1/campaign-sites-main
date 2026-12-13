import type { NextResponse } from 'next/server';
import { createSessionToken } from '@/lib/session-auth';
import { SESSION_COOKIE } from '@/lib/session-cookie';

/**
 * The cookies a password sign-in sets, for a route other than /api/auth/login
 * that has just proved who someone is (the intake, for the account it created).
 * The flags match the login route's exactly.
 */
export function setPasswordSessionCookies(
  response: NextResponse,
  user: { id: string; role: string },
  maxAge: number,
): void {
  const flags = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge };
  response.cookies.set(SESSION_COOKIE, createSessionToken(user.id), flags);
  // Routing hint for middleware only, never an authorization input (as in the login route).
  response.cookies.set('userRole', user.role, flags);
  // A new account has no passkey requirement and has just chosen its password.
  response.cookies.delete('passkey_required');
  response.cookies.delete('password_change_required');
}
