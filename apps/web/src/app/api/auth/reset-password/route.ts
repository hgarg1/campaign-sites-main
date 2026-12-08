import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { logger } from '@/lib/logger';
import { resetPasswordWithToken } from '@/lib/password-reset';
import { configuredPasswordPolicy, EDGE_WHITESPACE_MESSAGE, passwordPolicyRequirementText } from '@/lib/password-policy';

export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/reset-password { token, password, confirmPassword }
 *
 * Sets a new password from an emailed reset link. It does not sign the user
 * in: they go back to /login with the new password.
 */
export async function POST(request: NextRequest) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Password reset is temporarily unavailable.' }, { status: 503 });
  }

  try {
    const body = (await request.json()) as { token?: unknown; password?: unknown; confirmPassword?: unknown };
    const token = typeof body.token === 'string' ? body.token : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!password || password !== confirmPassword) {
      return NextResponse.json({ error: 'The two passwords must match.' }, { status: 400 });
    }

    const result = await resetPasswordWithToken(token, password);
    if (result.ok) {
      return NextResponse.json({ success: true });
    }
    if (result.reason === 'whitespace') {
      return NextResponse.json({ error: EDGE_WHITESPACE_MESSAGE, code: 'whitespace' }, { status: 400 });
    }
    if (result.reason === 'weak_password') {
      const requirements = passwordPolicyRequirementText(configuredPasswordPolicy());
      return NextResponse.json(
        { error: `The password must have: ${requirements.join(', ').toLowerCase()}.`, code: 'weak_password', requirements },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: 'This reset link is invalid, already used, or expired. Request a new one.', code: 'invalid_link' },
      { status: 400 },
    );
  } catch (error) {
    logger.error('Password reset failed', 'auth', error);
    return NextResponse.json({ error: 'Could not reset the password. Please try again.' }, { status: 500 });
  }
}
