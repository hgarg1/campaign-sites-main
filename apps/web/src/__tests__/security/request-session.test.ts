/**
 * lib/request-session: the one reader of a request's session (MOB-1). The
 * channel rules for mobile sessions (MOB-2) are in mobile-session.test.ts.
 */

let headerCookie: string | undefined;
let headerAuth: string | undefined;
const parse = jest.fn();
const sessionUser = jest.fn();

jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'campaignsites_session' && headerCookie ? { value: headerCookie } : undefined),
  }),
  headers: async () => ({ get: (name: string) => (name === 'authorization' ? headerAuth ?? null : null) }),
}));
jest.mock('@/lib/session-auth', () => ({
  parseAndVerifySessionToken: (...a: unknown[]) => parse(...a),
  getSessionUser: (...a: unknown[]) => sessionUser(...a),
}));

import {
  getRequestSession,
  getRequestSessionUser,
  getRequestUserId,
  readSessionToken,
} from '@/lib/request-session';

function requestWith(cookie?: string, authorization?: string) {
  return {
    cookies: { get: (name: string) => (name === 'campaignsites_session' && cookie ? { value: cookie } : undefined) },
    headers: { get: (name: string) => (name === 'authorization' ? authorization ?? null : null) },
  } as never;
}

beforeEach(() => {
  headerCookie = undefined;
  headerAuth = undefined;
  parse.mockReset();
  sessionUser.mockReset();
});

describe('readSessionToken', () => {
  it('reads the cookie from the request it is given', async () => {
    headerCookie = 'from-headers';
    expect(await readSessionToken(requestWith('from-request'))).toBe('from-request');
  });

  it('reads the current request through next/headers without one', async () => {
    headerCookie = 'from-headers';
    expect(await readSessionToken()).toBe('from-headers');
  });

  it('prefers a bearer token to the cookie', async () => {
    expect(await readSessionToken(requestWith('cookie-token', 'Bearer bearer-token'))).toBe('bearer-token');
  });

  it('is null when there is no cookie, or it is empty', async () => {
    expect(await readSessionToken()).toBeNull();
    expect(await readSessionToken(requestWith(''))).toBeNull();
  });
});

describe('getRequestSession', () => {
  it('verifies the token and returns the session, marked as a web session', async () => {
    parse.mockResolvedValue({ userId: 'u1', method: 'passkey', deviceId: null });
    expect(await getRequestSession(requestWith('tok'))).toEqual({
      userId: 'u1', method: 'passkey', channel: 'web', deviceId: null,
    });
    expect(parse).toHaveBeenCalledWith('tok');
  });

  it('is null without a token, and never calls the verifier', async () => {
    expect(await getRequestSession()).toBeNull();
    expect(parse).not.toHaveBeenCalled();
  });

  it('is null when the token does not verify', async () => {
    headerCookie = 'forged';
    parse.mockResolvedValue(null);
    expect(await getRequestSession()).toBeNull();
    expect(await getRequestUserId()).toBeNull();
  });

  it('gives the user id', async () => {
    parse.mockResolvedValue({ userId: 'u2', method: 'password', deviceId: null });
    expect(await getRequestUserId(requestWith('tok'))).toBe('u2');
  });
});

describe('getRequestSessionUser', () => {
  it('looks the user up for a verified session', async () => {
    headerCookie = 'tok';
    parse.mockResolvedValue({ userId: 'u1', method: 'password', deviceId: null });
    sessionUser.mockResolvedValue({ id: 'u1', email: 'a@example.com', name: null, role: 'GLOBAL_ADMIN' });
    expect(await getRequestSessionUser()).toMatchObject({ id: 'u1' });
    expect(sessionUser).toHaveBeenCalledWith('u1');
  });

  it('is null without a valid session, and looks nobody up', async () => {
    expect(await getRequestSessionUser()).toBeNull();
    headerCookie = 'forged';
    parse.mockResolvedValue(null);
    expect(await getRequestSessionUser()).toBeNull();
    expect(sessionUser).not.toHaveBeenCalled();
  });
});
