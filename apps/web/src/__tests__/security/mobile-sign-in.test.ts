/**
 * @jest-environment node
 *
 * MOB-3: the mobile app signs in. Same checks as the web (lib/password-sign-in,
 * lib/passkey-sign-in), but the app gets a device-bound token in the body and no
 * cookie, and an account that still has to set up a passkey gets no session.
 */
import { NextRequest } from 'next/server';

const db: any = {
  user: { findUnique: jest.fn(), update: jest.fn(async () => ({})) },
  passkeyCredential: { count: jest.fn(async () => 0), findUnique: jest.fn(), update: jest.fn() },
  mobileDevice: {
    create: jest.fn(),
    updateMany: jest.fn(async () => ({ count: 1 })),
    findFirst: jest.fn(async () => ({ lastSeenAt: new Date() })),
  },
  authFailure: { findMany: jest.fn(async () => []), create: jest.fn(), deleteMany: jest.fn(async () => ({ count: 0 })) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/password-hash', () => ({ verifyPassword: async (p: string, h: string) => h === `hash:${p}` }));

const verifyAuthenticationResponse = jest.fn();
jest.mock('@simplewebauthn/server', () => ({
  generateAuthenticationOptions: async () => ({ challenge: 'chal-1', rpId: 'localhost' }),
  verifyAuthenticationResponse: (...a: unknown[]) => verifyAuthenticationResponse(...a),
}));

import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { encodeChallengeToken } from '@/lib/passkey-sign-in';
import { POST as mobileLogin } from '@/app/api/mobile/auth/login/route';
import { GET as passkeyChallenge, POST as mobilePasskey } from '@/app/api/mobile/auth/passkey/route';
import { POST as mobileLogout } from '@/app/api/mobile/auth/logout/route';

const account = (over: Record<string, unknown> = {}) => ({
  id: 'u1',
  name: 'Sam',
  email: 'sam@example.com',
  role: 'USER',
  passwordHash: 'hash:right-password',
  passwordChangedAt: new Date('2026-01-01'),
  requirePasskey: false,
  deletedAt: null,
  suspendedAt: null,
  ...over,
});

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${url}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', host: 'localhost', ...headers },
  });

const signIn = (over: Record<string, unknown> = {}) =>
  mobileLogin(post('/api/mobile/auth/login', {
    email: 'sam@example.com',
    password: 'right-password',
    device: { platform: 'ios', name: 'Sam’s iPhone', appVersion: '1.0.0' },
    ...over,
  }));

beforeEach(() => {
  jest.clearAllMocks();
  db.passkeyCredential.count.mockResolvedValue(0);
  db.mobileDevice.create.mockResolvedValue({ id: 'dev1', platform: 'ios', name: 'Sam’s iPhone', createdAt: new Date() });
  db.mobileDevice.findFirst.mockResolvedValue({ lastSeenAt: new Date() });
});

describe('password sign-in on the app', () => {
  it('records the phone and returns a token bound to it, with no cookie', async () => {
    db.user.findUnique.mockResolvedValue(account());
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    const body = await res.json();
    expect(body).toMatchObject({ device: { id: 'dev1', platform: 'ios' }, user: { id: 'u1' }, signedInWith: 'password' });
    expect(db.mobileDevice.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'u1', platform: 'ios', name: 'Sam’s iPhone' }) })
    );
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, deletedAt: null, suspendedAt: null, requirePasskey: false });
    expect(await parseAndVerifySessionToken(body.token)).toEqual({ userId: 'u1', method: 'password', deviceId: 'dev1' });
    expect(db.user.update).toHaveBeenCalled(); // last sign-in stamped
  });

  it('needs the platform', async () => {
    const res = await signIn({ device: { platform: 'windows' } });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('device_required');
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it('gives the same answer for a wrong password, an unknown email and a suspended account', async () => {
    db.user.findUnique.mockResolvedValue(account());
    const wrong = await signIn({ password: 'nope' });
    db.user.findUnique.mockResolvedValue(null);
    const unknown = await signIn();
    db.user.findUnique.mockResolvedValue(account({ suspendedAt: new Date() }));
    const suspended = await signIn();
    for (const res of [wrong, unknown, suspended]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'Invalid email or password.' });
    }
    expect(db.mobileDevice.create).not.toHaveBeenCalled();
    expect(db.authFailure.create).toHaveBeenCalledTimes(3);
  });

  it('counts against the same attempt limit as the web', async () => {
    db.authFailure.findMany.mockResolvedValueOnce(
      Array.from({ length: 50 }, () => ({ createdAt: new Date() }))
    );
    const res = await signIn();
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe('throttled');
    expect(res.headers.get('retry-after')).toBeTruthy();
  });

  it('refuses a password for an account that signs in with a passkey', async () => {
    db.user.findUnique.mockResolvedValue(account({ requirePasskey: true }));
    db.passkeyCredential.count.mockResolvedValue(1);
    const res = await signIn();
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('passkey_required');
    expect(db.mobileDevice.create).not.toHaveBeenCalled();
  });

  it('gives no session, and stamps no sign-in, to an account that must first set up a passkey', async () => {
    db.user.findUnique.mockResolvedValue(account({ requirePasskey: true }));
    db.passkeyCredential.count.mockResolvedValue(0);
    const res = await signIn();
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('passkey_setup_required');
    expect(db.mobileDevice.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a temporary password', { passwordChangedAt: null }],
  ])('gives no session to %s: it must be changed on the web first', async (_label, over) => {
    db.user.findUnique.mockResolvedValue(account(over));
    const res = await signIn();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('password_change_required');
    expect(body.token).toBeUndefined();
    expect(db.mobileDevice.create).not.toHaveBeenCalled();
  });

  it('signs out the phone’s previous device, scoped to the same person', async () => {
    db.user.findUnique.mockResolvedValue(account());
    await signIn({ device: { platform: 'android', previousDeviceId: 'olddev' } });
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'olddev', userId: 'u1', revokedAt: null } })
    );
  });

  it('ignores a previous device id that could not be one', async () => {
    db.user.findUnique.mockResolvedValue(account());
    await signIn({ device: { platform: 'android', previousDeviceId: 'x"; DROP' } });
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
  });
});

describe('passkey sign-in on the app', () => {
  const passkeyBody = (over: Record<string, unknown> = {}) => ({
    challengeToken: encodeChallengeToken('chal-1'),
    response: { id: 'cred', rawId: Buffer.from('cred').toString('base64url'), response: {}, type: 'public-key' },
    device: { platform: 'android' },
    ...over,
  });
  const storedCredential = (userOver: Record<string, unknown> = {}) => ({
    id: 'pk1',
    credentialId: Buffer.from('cred'),
    publicKey: Buffer.from('key'),
    counter: 0,
    transports: [],
    revokedAt: null,
    user: { id: 'u1', name: 'Sam', email: 'sam@example.com', role: 'USER', requirePasskey: true, deletedAt: null, suspendedAt: null, ...userOver },
  });

  it('hands out a challenge in the body, not a cookie', async () => {
    const res = await passkeyChallenge(new NextRequest('http://localhost/api/mobile/auth/passkey', { headers: { host: 'localhost' } }));
    const body = await res.json();
    expect(body.options.challenge).toBe('chal-1');
    expect(typeof body.challengeToken).toBe('string');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('issues a device-bound passkey session, and insists the phone verified the person', async () => {
    db.passkeyCredential.findUnique.mockResolvedValue(storedCredential());
    verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
    const res = await mobilePasskey(post('/api/mobile/auth/passkey', passkeyBody()));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ signedInWith: 'passkey', device: { id: 'dev1' } });
    expect(verifyAuthenticationResponse).toHaveBeenCalledWith(
      expect.objectContaining({ requireUserVerification: true, expectedChallenge: 'chal-1' })
    );
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, deletedAt: null, suspendedAt: null, requirePasskey: true });
    db.passkeyCredential.count.mockResolvedValue(1);
    expect(await parseAndVerifySessionToken(body.token)).toEqual({ userId: 'u1', method: 'passkey', deviceId: 'dev1' });
  });

  it('accepts the configured Android app’s certificate-hash origin as well as the web origin (MOB-5)', async () => {
    process.env.MOBILE_ANDROID_PACKAGE = 'com.campaignsites.app';
    process.env.MOBILE_ANDROID_CERT_SHA256 = Array(32).fill('AB').join(':');
    try {
      db.passkeyCredential.findUnique.mockResolvedValue(storedCredential());
      verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
      expect((await mobilePasskey(post('/api/mobile/auth/passkey', passkeyBody()))).status).toBe(200);
      const { expectedOrigin } = verifyAuthenticationResponse.mock.calls.at(-1)[0];
      expect(expectedOrigin).toHaveLength(2);
      expect(expectedOrigin[1]).toBe(`android:apk-key-hash:${Buffer.alloc(32, 0xab).toString('base64url')}`);
    } finally {
      delete process.env.MOBILE_ANDROID_PACKAGE;
      delete process.env.MOBILE_ANDROID_CERT_SHA256;
    }
  });

  it('refuses a forged or missing challenge', async () => {
    for (const challengeToken of [undefined, 'forged', encodeChallengeToken('chal-1', Date.now() - 10 * 60_000)]) {
      const res = await mobilePasskey(post('/api/mobile/auth/passkey', passkeyBody({ challengeToken })));
      expect(res.status).toBe(400);
    }
    expect(db.mobileDevice.create).not.toHaveBeenCalled();
  });

  it('refuses a suspended account like an unknown credential', async () => {
    db.passkeyCredential.findUnique.mockResolvedValue(storedCredential({ suspendedAt: new Date() }));
    const res = await mobilePasskey(post('/api/mobile/auth/passkey', passkeyBody()));
    expect(res.status).toBe(401);
    expect(verifyAuthenticationResponse).not.toHaveBeenCalled();
  });
});

describe('signing out on the app', () => {
  it('signs the device out', async () => {
    db.user.findUnique.mockResolvedValue(account());
    const { token } = await (await signIn()).json();
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, deletedAt: null, suspendedAt: null, requirePasskey: false });
    const res = await mobileLogout(post('/api/mobile/auth/logout', {}, { authorization: `Bearer ${token}` }));
    expect(res.status).toBe(200);
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'dev1', userId: 'u1', revokedAt: null } })
    );
  });

  it('is not an error without a session', async () => {
    const res = await mobileLogout(post('/api/mobile/auth/logout', {}));
    expect(res.status).toBe(200);
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
  });
});

describe('sign-in input limits and timing (both web and app)', () => {
  it('refuses an over-long email before any pattern runs, and counts no attempt', async () => {
    const started = Date.now();
    const res = await signIn({ email: `a@${'.'.repeat(50_000)}@` });
    expect(res.status).toBe(400);
    expect(Date.now() - started).toBeLessThan(500);
    expect(db.authFailure.findMany).not.toHaveBeenCalled();
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it('refuses an over-long password', async () => {
    const res = await signIn({ password: 'x'.repeat(5000) });
    expect(res.status).toBe(400);
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});
