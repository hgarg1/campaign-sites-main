/**
 * The one place a request's session is read.
 *
 * Every route, layout and guard gets the signed-in user from here, never from the
 * cookie or the header itself; __tests__/security/session-reader.test.ts fails if
 * one does. A session arrives one of two ways:
 *
 *   - the web: the httpOnly session cookie (lib/session-cookie);
 *   - the mobile app: `Authorization: Bearer <token>`, a token that names its
 *     MobileDevice (lib/session-auth).
 *
 * Each kind of token is accepted only on its own channel. A web token sent as a
 * bearer, or an app token put in the cookie, is no session at all. When a request
 * carries a bearer token, that is the session it is judged by, cookie or not.
 *
 * App sessions are accepted only where a route opts in with `{ allowMobile: true }`
 * (the tenant API, notifications, the app's own routes). Everywhere else, the
 * whole admin API included, a request with an app session has no session: a
 * route made for the web is not open to the app by accident. The session-reader
 * test lists the files that opt in.
 *
 * Pass the request when the handler has one: the session is read from that
 * request. Without one, it is read from the current request through next/headers,
 * which is how layouts, pages and helpers that have no request object read it.
 */

import { cookies, headers } from 'next/headers';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from './session-cookie';
import {
  getSessionUser,
  parseAndVerifySessionToken,
  type SessionMethod,
} from './session-auth';

export type SessionChannel = 'web' | 'mobile';

export type RequestSession = {
  userId: string;
  method: SessionMethod;
  /** 'mobile' for the app's bearer sessions, 'web' for the cookie. */
  channel: SessionChannel;
  /** The MobileDevice of a mobile session; null on the web. */
  deviceId: string | null;
};

type RequestLike = Pick<NextRequest, 'cookies' | 'headers'>;

export type SessionOptions = {
  /** Accept the mobile app's bearer sessions as well as the web's. Default: web only. */
  allowMobile?: boolean;
};

const BEARER = /^Bearer\s+([A-Za-z0-9_-]+={0,2})\s*$/i;

type Credential = { token: string; channel: SessionChannel };

async function readCredential(request?: RequestLike): Promise<Credential | null> {
  const authorization = request ? request.headers.get('authorization') : (await headers()).get('authorization');
  if (authorization && /^Bearer\b/i.test(authorization)) {
    const match = BEARER.exec(authorization);
    // A malformed bearer header is no session; it does not fall back to the cookie.
    return match ? { token: match[1], channel: 'mobile' } : null;
  }
  const cookie = request ? request.cookies.get(SESSION_COOKIE)?.value : (await cookies()).get(SESSION_COOKIE)?.value;
  return cookie ? { token: cookie, channel: 'web' } : null;
}

/**
 * The raw session token a request carries, unverified. Only for passing the
 * session on, as the email template page does when it calls the admin API for
 * the signed-in admin; to learn who is signed in, use getRequestSession.
 */
export async function readSessionToken(request?: RequestLike): Promise<string | null> {
  return (await readCredential(request))?.token ?? null;
}

/**
 * The verified session, or null when there is none, it is not valid, it came by
 * the wrong channel, or it is an app session and the route has not opted in.
 */
export async function getRequestSession(
  request?: RequestLike,
  options: SessionOptions = {}
): Promise<RequestSession | null> {
  const credential = await readCredential(request);
  if (!credential) return null;
  if (credential.channel === 'mobile' && !options.allowMobile) return null;
  const session = await parseAndVerifySessionToken(credential.token);
  if (!session?.userId) return null;
  const deviceId = session.deviceId ?? null;
  // An app token only as a bearer, a web token only in the cookie.
  if ((credential.channel === 'mobile') !== (deviceId !== null)) return null;
  return { userId: session.userId, method: session.method, channel: credential.channel, deviceId };
}

/** The signed-in user's id, or null. */
export async function getRequestUserId(request?: RequestLike, options: SessionOptions = {}): Promise<string | null> {
  return (await getRequestSession(request, options))?.userId ?? null;
}

/** The signed-in web user's id, email, name and role, or null. For layouts and pages. */
export async function getRequestSessionUser(request?: RequestLike) {
  const session = await getRequestSession(request);
  return session ? getSessionUser(session.userId) : null;
}
