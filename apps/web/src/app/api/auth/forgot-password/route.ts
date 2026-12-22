import { NextRequest, NextResponse } from 'next/server';
import { waitUntil } from '@vercel/functions';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { logger } from '@/lib/logger';
import { issuePasswordReset } from '@/lib/password-reset';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The same answer whether or not the address has an account. */
const ACCEPTED = {
  success: true,
  message: 'If an account exists for that address, we have emailed it a link to reset the password. The link works for 1 hour.',
};

/**
 * POST /api/auth/forgot-password { email }
 *
 * Answers before doing the work, so neither the reply nor its timing says
 * whether the address has an account; the link is issued and emailed
 * afterwards (waitUntil keeps the function alive until it is done).
 */
export async function POST(request: NextRequest) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Password reset is temporarily unavailable.' }, { status: 503 });
  }

  let email = '';
  try {
    const body = (await request.json()) as { email?: unknown };
    email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  } catch {
    // Fall through to the validation error.
  }
  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
  }

  // live: published by send — EmailService.send publishes `admin:email` (the Email page's counts)
  // for each email sent or failed. No screen lists reset links. Unauthenticated, but bounded by
  // sending: only for an account that exists, at most RESET_MAX_PER_WINDOW (3) per 15 minutes.
  waitUntil(
    issuePasswordReset({ email }).catch((error) => {
      logger.error('Password reset request failed', 'auth', error);
    }),
  );

  return NextResponse.json(ACCEPTED);
}
