/**
 * The one place a request's session is read.
 *
 * Every route, layout and guard gets the signed-in user from here, never from the
 * cookie itself. Today a session arrives only in the session cookie. The mobile
 * app (docs/MOBILE_APP_PLAN.md) will send its session in the Authorization header,
 * and that is added here, once, rather than in every route that reads a session.
 * __tests__/security/session-reader.test.ts fails if a route reads the cookie or
 * verifies a token on its own.
 *
 * Pass the request when the handler has one: the session is read from that
 * request. Without one, it is read from the current request through next/headers,
 * which is how layouts, pages and helpers that have no request object read it.
 */

import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from './session-cookie';
import { getSessionUserFromToken, parseAndVerifySessionToken, type SessionMethod } from './session-auth';

export type RequestSession = { userId: string; method: SessionMethod };

type RequestWithCookies = Pick<NextRequest, 'cookies'>;

/**
 * The raw session token a request carries, unverified. Only for passing the
 * session on, as the email template page does when it calls the admin API for
 * the signed-in admin; to learn who is signed in, use getRequestSession.
 */
export async function readSessionToken(request?: RequestWithCookies): Promise<string | null> {
  const token = request ? request.cookies.get(SESSION_COOKIE)?.value : (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? token : null;
}

/** The verified session (user and how they signed in), or null when there is none or it is not valid. */
export async function getRequestSession(request?: RequestWithCookies): Promise<RequestSession | null> {
  const token = await readSessionToken(request);
  if (!token) return null;
  const session = await parseAndVerifySessionToken(token);
  return session?.userId ? session : null;
}

/** The signed-in user's id, or null. */
export async function getRequestUserId(request?: RequestWithCookies): Promise<string | null> {
  return (await getRequestSession(request))?.userId ?? null;
}

/** The signed-in user's id, email, name and role, or null. */
export async function getRequestSessionUser(request?: RequestWithCookies) {
  const token = await readSessionToken(request);
  return token ? getSessionUserFromToken(token) : null;
}
