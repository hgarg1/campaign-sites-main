import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE } from '@/lib/session-cookie';
import { readSessionToken } from '@/lib/request-session';
import { webSessionKey } from '@/lib/live-session-key';
import { endSession } from '@/lib/live-publish';
import { sessionIssuedAt } from '@/lib/session-auth';

export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/logout: the web signs out by dropping its cookie. A web session is a signed
 * token with no row of its own, so nothing is revoked on the server: the token itself stays
 * valid until it expires (or the password changes, or the account is suspended).
 */
export async function POST(request: NextRequest) {
  // PUSH-8: this session's live sockets close (4401) and its tabs stop listening. No screen lists a web session.
  // Only a correctly signed token (a signature check, no lookup), so a junk cookie publishes nothing.
  const token = await readSessionToken(request);
  if (token && sessionIssuedAt(token) !== null) endSession(webSessionKey(token));

  const response = NextResponse.json({ success: true }, { status: 200 });

  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });

  response.cookies.set('userRole', '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });

  return response;
}
