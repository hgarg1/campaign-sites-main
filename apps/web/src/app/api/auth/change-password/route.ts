import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { createSessionToken, parseAndVerifySessionToken, SESSION_MAX_AGE_SECONDS } from '@/lib/session-auth';
import { hashPassword, verifyPassword } from '@/lib/password-hash';
import { logger } from '@/lib/logger';
import { configuredPasswordPolicy, EDGE_WHITESPACE_MESSAGE, newPasswordProblem, passwordPolicyRequirementText } from '@/lib/password-policy';
import { checkThrottle, clearFailures, clientIp, recordFailure, retryMessage } from '@/lib/auth-throttle';
import { notifyPasswordChanged } from '@/lib/password-notice';

export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/change-password { currentPassword, newPassword, confirmPassword }
 *
 * The signed-in user changes their own password (/admin/portal/password, and
 * the forced first change at /change-password).
 *
 * - The current password is required, except for an account still on the
 *   temporary password it was created with (`passwordChangedAt` null).
 * - The new password must meet the deployment's policy, the same one the
 *   reset flow enforces, and must differ from the current one.
 * - The new password is never trimmed. Login trims what is typed, so a new
 *   password with leading or trailing spaces could never be used to log in:
 *   it is refused instead. The current password is trimmed, as login does.
 * - Wrong current passwords are limited (lib/auth-throttle), so a stolen
 *   session cannot be used to find the password.
 * - A change signs out every other session (sessions issued before
 *   passwordChangedAt are refused); this device gets a fresh session cookie.
 *   The account's email is told about the change.
 *
 * Error responses carry a `code` so the page can point at the right field.
 */

type Body = { currentPassword?: unknown; newPassword?: unknown; confirmPassword?: unknown };

const fail = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, code, ...extra }, { status });

export async function POST(request: Request) {
  if (!isDatabaseEnabled()) {
    return fail(503, 'unavailable', 'Password changes are unavailable right now. Try again shortly.');
  }

  try {
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get('campaignsites_session')?.value;
    const parsed = sessionToken ? await parseAndVerifySessionToken(sessionToken) : null;
    if (!parsed?.userId) return fail(401, 'unauthenticated', 'Your session has ended. Log in again.');

    const body = ((await request.json().catch(() => null)) ?? {}) as Body;
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!newPassword) return fail(400, 'new_required', 'Enter a new password.');
    if (newPassword !== confirmPassword) return fail(400, 'mismatch', 'The new password and its confirmation don’t match.');
    const policy = configuredPasswordPolicy();
    const problem = newPasswordProblem(newPassword, policy);
    if (problem === 'whitespace') return fail(400, 'whitespace', EDGE_WHITESPACE_MESSAGE);
    if (problem === 'weak_password') {
      const requirements = passwordPolicyRequirementText(policy);
      return fail(400, 'weak_password', `The new password must have: ${requirements.join(', ').toLowerCase()}.`, { requirements });
    }

    const user = await prisma.user.findUnique({
      where: { id: parsed.userId },
      select: { id: true, email: true, name: true, passwordHash: true, passwordChangedAt: true, deletedAt: true, suspendedAt: true },
    });
    if (!user || user.deletedAt || user.suspendedAt) return fail(401, 'unauthenticated', 'Your session has ended. Log in again.');

    // A temporary password from account creation may be replaced without it.
    const temporary = user.passwordChangedAt === null;
    const ip = clientIp(request.headers);
    if (!temporary) {
      if (!currentPassword) return fail(400, 'current_required', 'Enter your current password.');
      const throttle = await checkThrottle('change_password', user.id, ip);
      if (throttle.limited) {
        logger.warn('Password change refused: too many wrong current passwords', 'auth', { userId: user.id });
        return NextResponse.json(
          { error: retryMessage(throttle.retryAfterSeconds), code: 'throttled' },
          { status: 429, headers: { 'retry-after': String(throttle.retryAfterSeconds) } },
        );
      }
      if (!(await verifyPassword(currentPassword, user.passwordHash))) {
        await recordFailure('change_password', user.id, ip);
        logger.warn('Password change refused: wrong current password', 'auth', { userId: user.id });
        return fail(400, 'wrong_current', 'That isn’t your current password.');
      }
    }
    if (await verifyPassword(newPassword, user.passwordHash)) {
      return fail(400, 'same_password', 'Choose a password different from your current one.');
    }

    const changedAt = new Date();
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword), passwordChangedAt: changedAt },
    });
    await clearFailures('change_password', user.id);
    logger.info('Password changed', 'auth', { userId: user.id, firstChange: temporary });
    await notifyPasswordChanged(user, 'changed', changedAt);

    // Minted after changedAt, so this session survives the change and every older one does not.
    // It keeps the way this device signed in: a passkey session stays one.
    const response = NextResponse.json({ success: true, passwordChangedAt: changedAt.toISOString() }, { status: 200 });
    response.cookies.set('campaignsites_session', createSessionToken(user.id, parsed.method), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    return response;
  } catch (error) {
    logger.error('Password change failed', 'auth', error);
    return fail(500, 'error', 'We couldn’t change your password. Please try again.');
  }
}
