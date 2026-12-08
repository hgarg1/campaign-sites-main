/**
 * @jest-environment node
 *
 * "Require a passkey" is enforced, not just suggested. A session records how it
 * was signed in (inside the signed payload). An account that requires a passkey
 * and has an active one accepts passkey sessions only: password sign-in is
 * refused and existing password sessions stop working. With no active passkey
 * the password still works, so the person can register one, and every admin
 * page is sent to passkey setup.
 */
import { NextRequest } from 'next/server';

const db: any = {
  user: { findUnique: jest.fn(), update: jest.fn() },
  passkeyCredential: { count: jest.fn() },
  authFailure: { findMany: jest.fn(async () => []), create: jest.fn(), deleteMany: jest.fn(async () => ({ count: 0 })) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/password-hash', () => ({ verifyPassword: async (p: string, h: string) => h === `hash:${p}` }));

import { createSessionToken, parseAndVerifySessionToken } from '@/lib/session-auth';
import { POST as login } from '@/app/api/auth/login/route';

const sessionUser = (over: Record<string, unknown> = {}) => ({
  passwordChangedAt: null,
  deletedAt: null,
  suspendedAt: null,
  requirePasskey: false,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  db.passkeyCredential.count.mockResolvedValue(0);
});

describe('sessions record how they were signed in', () => {
  it('reads a passkey session as one, and a default or old-style token as a password session', async () => {
    db.user.findUnique.mockResolvedValue(sessionUser());
    expect(await parseAndVerifySessionToken(createSessionToken('u1', 'passkey'))).toEqual({ userId: 'u1', method: 'passkey', deviceId: null });
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toEqual({ userId: 'u1', method: 'password', deviceId: null });
  });

  it('cannot be turned into a passkey session by editing the token', async () => {
    db.user.findUnique.mockResolvedValue(sessionUser());
    const decoded = Buffer.from(createSessionToken('u1'), 'base64url').toString('utf-8');
    const [userId, issuedAt, nonce, sig] = decoded.split(':');
    const forged = Buffer.from(`${userId}:${issuedAt}:pk.${nonce}:${sig}`).toString('base64url');
    expect(await parseAndVerifySessionToken(forged)).toBeNull();
  });
});

describe('an account that requires a passkey', () => {
  it('refuses password sessions once it has an active passkey, and accepts passkey sessions', async () => {
    db.user.findUnique.mockResolvedValue(sessionUser({ requirePasskey: true }));
    db.passkeyCredential.count.mockResolvedValue(1);
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toBeNull();
    expect(await parseAndVerifySessionToken(createSessionToken('u1', 'passkey'))).toEqual({ userId: 'u1', method: 'passkey', deviceId: null });
    expect(db.passkeyCredential.count).toHaveBeenCalledWith({ where: { userId: 'u1', revokedAt: null } });
  });

  it('keeps a password session valid while it has no active passkey, so one can be registered', async () => {
    db.user.findUnique.mockResolvedValue(sessionUser({ requirePasskey: true }));
    db.passkeyCredential.count.mockResolvedValue(0);
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toEqual({ userId: 'u1', method: 'password', deviceId: null });
  });

  it('fails closed when the passkey count cannot be read', async () => {
    db.user.findUnique.mockResolvedValue(sessionUser({ requirePasskey: true }));
    db.passkeyCredential.count.mockRejectedValue(new Error('db down'));
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toBeNull();
  });

  it('costs nothing extra for accounts without the requirement', async () => {
    db.user.findUnique.mockResolvedValue(sessionUser());
    await parseAndVerifySessionToken(createSessionToken('u1'));
    expect(db.passkeyCredential.count).not.toHaveBeenCalled();
  });
});

describe('password sign-in', () => {
  const attempt = (password: string) =>
    login(
      new NextRequest('https://web.test/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.9' },
        body: JSON.stringify({ email: 'ada@example.com', password }),
      })
    );
  const ada = (requirePasskey: boolean) => ({
    id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'GLOBAL_ADMIN', passwordHash: 'hash:Right-Passw0rd!',
    requirePasskey, deletedAt: null, suspendedAt: null, passwordChangedAt: new Date('2026-01-01'),
  });

  it('is refused with passkey_required when the account requires a passkey and has one, with no session', async () => {
    db.user.findUnique.mockResolvedValue(ada(true));
    db.passkeyCredential.count.mockResolvedValue(2);
    const res = await attempt('Right-Passw0rd!');
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('passkey_required');
    expect(res.cookies.get('campaignsites_session')).toBeUndefined();
    expect(db.user.update).not.toHaveBeenCalled(); // no last-login stamp
  });

  it('says only "invalid" for a wrong password on such an account, disclosing nothing', async () => {
    db.user.findUnique.mockResolvedValue(ada(true));
    db.passkeyCredential.count.mockResolvedValue(2);
    const res = await attempt('wrong');
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBeUndefined();
  });

  it('works without an active passkey, and sends the session to passkey setup', async () => {
    db.user.findUnique.mockResolvedValue(ada(true));
    db.passkeyCredential.count.mockResolvedValue(0);
    const res = await attempt('Right-Passw0rd!');
    expect(res.status).toBe(200);
    expect(res.cookies.get('campaignsites_session')?.value).toBeTruthy();
    expect(res.cookies.get('passkey_required')?.value).toBe('1');
  });

  it('clears the setup redirect for accounts without the requirement', async () => {
    db.user.findUnique.mockResolvedValue(ada(false));
    const res = await attempt('Right-Passw0rd!');
    expect(res.status).toBe(200);
    expect(res.cookies.get('passkey_required')?.value ?? '').toBe('');
    expect(db.passkeyCredential.count).not.toHaveBeenCalled();
  });
});
