/**
 * MOB-2: mobile sessions. A mobile token names its device inside the signed
 * payload, is accepted only as a bearer, and stops working when its device is
 * signed out. A web token is accepted only in the cookie.
 */

const user = { passwordChangedAt: null, deletedAt: null, suspendedAt: null, requirePasskey: false };
const findUser = jest.fn(async () => user);
const findDevice = jest.fn();
const updateDevice = jest.fn(async () => ({}));
const updateManyDevices = jest.fn();
const createDevice = jest.fn();

jest.mock('@/lib/database', () => ({
  prisma: {
    user: { findUnique: (...a: unknown[]) => findUser(...(a as [])) },
    passkeyCredential: { count: async () => 0 },
    mobileDevice: {
      findFirst: (...a: unknown[]) => findDevice(...a),
      update: (...a: unknown[]) => updateDevice(...(a as [])),
      updateMany: (...a: unknown[]) => updateManyDevices(...a),
      create: (...a: unknown[]) => createDevice(...a),
    },
  },
}));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));

let headerCookie: string | undefined;
let headerAuth: string | undefined;
jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'campaignsites_session' && headerCookie ? { value: headerCookie } : undefined),
  }),
  headers: async () => ({ get: (name: string) => (name === 'authorization' ? headerAuth ?? null : null) }),
}));

import { createHmac, randomBytes } from 'node:crypto';
import { createSessionToken, parseAndVerifySessionToken, sessionIssuedAt } from '@/lib/session-auth';
import { getRequestSession } from '@/lib/request-session';
import { registerMobileDevice, revokeMobileDevice } from '@/lib/mobile-devices';

/** A token signed with the session secret around any nonce, to test what the reader accepts. */
function signedWithNonce(userId: string, nonce: string) {
  const payload = `${userId}:${Date.now()}:${nonce}`;
  const sig = createHmac('sha256', process.env.AUTH_SESSION_SECRET ?? 'dev-session-secret').update(payload).digest('hex');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

function request(opts: { cookie?: string; authorization?: string }) {
  return {
    cookies: { get: (n: string) => (n === 'campaignsites_session' && opts.cookie ? { value: opts.cookie } : undefined) },
    headers: { get: (n: string) => (n === 'authorization' ? opts.authorization ?? null : null) },
  } as never;
}

beforeEach(() => {
  headerCookie = undefined;
  headerAuth = undefined;
  findUser.mockClear();
  findDevice.mockReset();
  findDevice.mockResolvedValue({ lastSeenAt: new Date() });
  updateDevice.mockClear();
  updateManyDevices.mockReset();
  createDevice.mockReset();
});

describe('session token marks', () => {
  it('a web token has no device', async () => {
    const session = await parseAndVerifySessionToken(createSessionToken('u1'));
    expect(session).toEqual({ userId: 'u1', method: 'password', deviceId: null });
    expect(findDevice).not.toHaveBeenCalled();
  });

  it('a mobile token names its device and sign-in method', async () => {
    const session = await parseAndVerifySessionToken(createSessionToken('u1', 'passkey', { deviceId: 'dev1' }));
    expect(session).toEqual({ userId: 'u1', method: 'passkey', deviceId: 'dev1' });
    expect(findDevice).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'dev1', userId: 'u1', revokedAt: null } })
    );
  });

  it('says when a signed token was issued, and nothing for a forged one (MOB-15)', () => {
    const before = Date.now();
    const token = createSessionToken('u1', 'password', { deviceId: 'dev1' });
    expect(sessionIssuedAt(token)).toBeGreaterThanOrEqual(before);
    expect(sessionIssuedAt(token)).toBeLessThanOrEqual(Date.now());
    const [userId, , nonce, signature] = Buffer.from(token, 'base64url').toString().split(':');
    const backdated = Buffer.from(`${userId}:${Date.now() + 3_600_000}:${nonce}:${signature}`).toString('base64url');
    expect(sessionIssuedAt(backdated)).toBeNull();
    expect(sessionIssuedAt('not-a-token')).toBeNull();
  });

  it('still reads tokens issued before the marks existed', async () => {
    expect(await parseAndVerifySessionToken(signedWithNonce('u1', randomBytes(8).toString('hex')))).toEqual({
      userId: 'u1', method: 'password', deviceId: null,
    });
    expect(await parseAndVerifySessionToken(signedWithNonce('u1', `pk.${randomBytes(8).toString('hex')}`))).toEqual({
      userId: 'u1', method: 'passkey', deviceId: null,
    });
  });

  it('refuses a token with a mark it does not know, or a repeated mark', async () => {
    for (const nonce of ['admin.abc123', 'pk.pk.abc123', 'd-a.d-b.abc123', 'd-.abc123', 'd-bad!id.abc123', 'pk.']) {
      expect(await parseAndVerifySessionToken(signedWithNonce('u1', nonce))).toBeNull();
    }
  });

  it('cannot move a device mark onto another token: the signature covers it', async () => {
    const web = Buffer.from(createSessionToken('u1'), 'base64url').toString();
    const [userId, issuedAt, nonce, sig] = web.split(':');
    const forged = Buffer.from(`${userId}:${issuedAt}:d-dev1.${nonce}:${sig}`).toString('base64url');
    expect(await parseAndVerifySessionToken(forged)).toBeNull();
  });

  it('refuses a device id that could break the token format', () => {
    expect(() => createSessionToken('u1', 'password', { deviceId: 'a.b' })).toThrow();
    expect(() => createSessionToken('u1', 'password', { deviceId: 'a:b' })).toThrow();
    expect(() => createSessionToken('u1', 'password', { deviceId: '' })).toThrow();
  });
});

describe('a signed-out device', () => {
  it('ends the session at once', async () => {
    findDevice.mockResolvedValue(null);
    expect(await parseAndVerifySessionToken(createSessionToken('u1', 'passkey', { deviceId: 'dev1' }))).toBeNull();
  });

  it('fails closed when the device cannot be read', async () => {
    findDevice.mockRejectedValue(new Error('db down'));
    expect(await parseAndVerifySessionToken(createSessionToken('u1', 'passkey', { deviceId: 'dev1' }))).toBeNull();
  });

  it('notes when a device was last seen, at most every five minutes, without failing on a write error', async () => {
    findDevice.mockResolvedValue({ lastSeenAt: new Date(Date.now() - 10 * 60_000) });
    updateManyDevices.mockRejectedValueOnce(new Error('write failed'));
    expect(await parseAndVerifySessionToken(createSessionToken('u1', 'password', { deviceId: 'dev1' }))).not.toBeNull();
    expect(updateManyDevices).toHaveBeenCalledTimes(1);
    // Conditional on the old value, so parallel requests write once.
    expect(updateManyDevices.mock.calls[0][0]).toMatchObject({ where: { id: 'dev1', OR: expect.any(Array) } });

    updateManyDevices.mockClear();
    findDevice.mockResolvedValue({ lastSeenAt: new Date() });
    await parseAndVerifySessionToken(createSessionToken('u1', 'password', { deviceId: 'dev1' }));
    expect(updateManyDevices).not.toHaveBeenCalled();
  });

  it('is still subject to suspension like any session', async () => {
    findUser.mockResolvedValueOnce({ ...user, suspendedAt: new Date() } as never);
    expect(await parseAndVerifySessionToken(createSessionToken('u1', 'passkey', { deviceId: 'dev1' }))).toBeNull();
  });
});

describe('each kind of session on its own channel', () => {
  const web = () => createSessionToken('u1');
  const app = () => createSessionToken('u1', 'passkey', { deviceId: 'dev1' });

  it('accepts a web token in the cookie', async () => {
    expect(await getRequestSession(request({ cookie: web() }))).toEqual({
      userId: 'u1', method: 'password', channel: 'web', deviceId: null,
    });
  });

  it('accepts an app token as a bearer, where the route lets the app in', async () => {
    expect(await getRequestSession(request({ authorization: `Bearer ${app()}` }), { allowMobile: true })).toEqual({
      userId: 'u1', method: 'passkey', channel: 'mobile', deviceId: 'dev1',
    });
  });

  it('refuses an app token everywhere else: routes are web-only unless they opt in', async () => {
    expect(await getRequestSession(request({ authorization: `Bearer ${app()}` }))).toBeNull();
    expect(findUser).not.toHaveBeenCalled();
  });

  it('refuses an app token in the cookie', async () => {
    expect(await getRequestSession(request({ cookie: app() }))).toBeNull();
    expect(await getRequestSession(request({ cookie: app() }), { allowMobile: true })).toBeNull();
  });

  it('refuses a web token as a bearer', async () => {
    expect(await getRequestSession(request({ authorization: `Bearer ${web()}` }), { allowMobile: true })).toBeNull();
  });

  it('judges a request by its bearer token when it has one, and never falls back to the cookie', async () => {
    for (const allowMobile of [false, true]) {
      expect(await getRequestSession(request({ cookie: web(), authorization: 'Bearer not-a-token' }), { allowMobile })).toBeNull();
      expect(await getRequestSession(request({ cookie: web(), authorization: 'Bearer a b' }), { allowMobile })).toBeNull();
    }
  });

  it('ignores an Authorization header that is not a bearer token', async () => {
    expect(await getRequestSession(request({ cookie: web(), authorization: 'Basic dXNlcjpwYXNz' }))).toMatchObject({
      channel: 'web',
    });
  });

  it('reads the bearer header through next/headers when there is no request', async () => {
    headerAuth = `Bearer ${app()}`;
    expect(await getRequestSession(undefined, { allowMobile: true })).toMatchObject({ channel: 'mobile', deviceId: 'dev1' });
    expect(await getRequestSession()).toBeNull();
    headerAuth = undefined;
    headerCookie = app();
    expect(await getRequestSession(undefined, { allowMobile: true })).toBeNull();
  });
});

describe('lib/mobile-devices', () => {
  it('records a device with a cleaned-up name', async () => {
    createDevice.mockResolvedValue({ id: 'dev1' });
    await registerMobileDevice({ userId: 'u1', platform: 'ios', name: '  Sam\u0000s\n  iPhone ', appVersion: 42 });
    expect(createDevice).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'u1', platform: 'ios', name: 'Sam s iPhone', appVersion: null }) })
    );
  });

  it('refuses an unknown platform', async () => {
    await expect(registerMobileDevice({ userId: 'u1', platform: 'web' as never })).rejects.toThrow();
    expect(createDevice).not.toHaveBeenCalled();
  });

  it('signs a device out only for its owner, once, and drops its push token', async () => {
    updateManyDevices.mockResolvedValue({ count: 1 });
    expect(await revokeMobileDevice({ deviceId: 'dev1', userId: 'u1', revokedByUserId: 'admin1' })).toBe(true);
    expect(updateManyDevices).toHaveBeenCalledWith({
      where: { id: 'dev1', userId: 'u1', revokedAt: null },
      data: expect.objectContaining({ revokedByUserId: 'admin1', pushToken: null, revokedAt: expect.any(Date) }),
    });
    updateManyDevices.mockResolvedValue({ count: 0 });
    expect(await revokeMobileDevice({ deviceId: 'dev1', userId: 'u1', revokedByUserId: 'u1' })).toBe(false);
  });
});
