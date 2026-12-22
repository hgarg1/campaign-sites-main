import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { logger } from '@/lib/logger';
import { hashPassword } from '@/lib/password-hash';
import { EDGE_WHITESPACE_MESSAGE, newPasswordProblem } from '@/lib/password-policy';
import { currentPasswordPolicy, sessionMaxAgeSeconds } from '@/lib/security-config';
import { createSessionToken } from '@/lib/session-auth';
import { recordLastLogin } from '@/lib/last-login';
import { findInviteByToken, signUpWithInvite } from '@/lib/org-invites';
import { SESSION_COOKIE } from '@/lib/session-cookie';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const STATUS = { not_found: 404, expired: 410, used: 410, has_account: 409 } as const;
const MESSAGE = {
  not_found: 'This invite link is not valid. Ask for a new one.',
  expired: 'This invite has expired. Ask the person who invited you to resend it.',
  used: 'This invite has already been used.',
  has_account: 'An account with this email already exists. Log in to accept the invite.',
} as const;

/**
 * PW-316: someone invited without an account creates one, with the invited
 * email, and joins the org; then they are signed in. The same password rules
 * as the get-started form apply.
 */
export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { name?: unknown; password?: unknown; confirmPassword?: unknown };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!name || name.length > 120) return NextResponse.json({ error: 'Enter your full name.' }, { status: 400 });
  if (password !== body.confirmPassword) return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
  // Login trims what is typed, so a password with edge spaces could never be used.
  const problem = newPasswordProblem(password, await currentPasswordPolicy());
  if (problem === 'whitespace') return NextResponse.json({ error: EDGE_WHITESPACE_MESSAGE }, { status: 400 });
  if (problem) return NextResponse.json({ error: 'Password does not meet the security requirements.' }, { status: 400 });

  // Check the link before spending time on the hash.
  const found = await findInviteByToken(params.token);
  if (!found.ok) return NextResponse.json({ error: MESSAGE[found.reason], reason: found.reason }, { status: STATUS[found.reason] });

  const result = await signUpWithInvite(params.token, { name, passwordHash: await hashPassword(password) });
  if (!result.ok) return NextResponse.json({ error: MESSAGE[result.reason], reason: result.reason }, { status: STATUS[result.reason] });

  logger.info('Account created from an invite', 'auth', { userId: result.userId, organizationId: result.organizationId });
  // The new account is signed in below, so this is its first login.
  await recordLastLogin(result.userId);
  const response = NextResponse.json({ organizationId: result.organizationId }, { status: 201 });
  const cookie = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: await sessionMaxAgeSeconds() };
  response.cookies.set(SESSION_COOKIE, createSessionToken(result.userId), cookie);
  // Routing hint for middleware only, as the login route sets it.
  response.cookies.set('userRole', 'USER', cookie);
  // A new member on the organization's team (the invite used), and a new person on the admin's list.
  publishSoon(topics.org(result.organizationId).team, topics.admin.users);
  return response;
}
