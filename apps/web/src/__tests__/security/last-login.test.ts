/**
 * @jest-environment node
 *
 * Every successful sign-in stamps User.lastLoginAt — password login, passkey
 * sign-in and invite signup — and a failed stamp never fails the sign-in.
 * Sessions of suspended or deleted users are refused, and a suspended user
 * cannot sign in with a passkey.
 */
import { NextRequest } from 'next/server';

const db: any = {
  user: { findUnique: jest.fn(), update: jest.fn() },
  passkeyCredential: { findUnique: jest.fn(), update: jest.fn() },
  authFailure: {
    findMany: jest.fn(async () => []),
    create: jest.fn(async () => ({})),
    deleteMany: jest.fn(async () => ({ count: 0 })),
  },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/password-hash', () => ({
  verifyPassword: async (p: string, h: string) => h === `hash:${p}`,
  hashPassword: async (p: string) => `hash:${p}`,
}));
jest.mock('@simplewebauthn/server', () => ({
  generateAuthenticationOptions: jest.fn(async () => ({ challenge: 'challenge-1' })),
  verifyAuthenticationResponse: jest.fn(async () => ({ verified: true, authenticationInfo: { newCounter: 2 } })),
}));
jest.mock('@/lib/org-invites', () => ({
  findInviteByToken: jest.fn(async () => ({ ok: true })),
  signUpWithInvite: jest.fn(async () => ({ ok: true, userId: 'invited-user', organizationId: 'org-1' })),
}));

import { logger } from '@/lib/logger';
import { createSessionToken, parseAndVerifySessionToken } from '@/lib/session-auth';
import { POST as login } from '@/app/api/auth/login/route';
import { GET as passkeyOptions, POST as passkeyAuth } from '@/app/api/auth/passkey/authenticate/route';
import { POST as inviteSignup } from '@/app/api/invites/[token]/signup/route';

const PASSWORD = 'Correct-Horse-9-Battery';

const account = (over: Record<string, unknown> = {}) => ({
  id: 'u1',
  email: 'pat@example.com',
  name: 'Pat',
  role: 'USER',
  passwordHash: `hash:${PASSWORD}`,
  requirePasskey: false,
  deletedAt: null,
  suspendedAt: null,
  passwordChangedAt: new Date('2026-01-01'),
  ...over,
});

const loginRequest = () =>
  new NextRequest('http://localhost/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'pat@example.com', password: PASSWORD }),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
  });

beforeEach(() => {
  jest.clearAllMocks();
  db.user.update.mockResolvedValue({});
});

describe('password login', () => {
  it('stamps lastLoginAt on success', async () => {
    db.user.findUnique.mockResolvedValue(account());
    const res = await login(loginRequest());
    expect(res.status).toBe(200);
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { lastLoginAt: expect.any(Date) } });
  });

  it('still signs in when the stamp fails', async () => {
    db.user.findUnique.mockResolvedValue(account());
    db.user.update.mockRejectedValue(new Error('db down'));
    const res = await login(loginRequest());
    expect(res.status).toBe(200);
    expect(res.cookies.get('campaignsites_session')?.value).toBeTruthy();
    expect(logger.warn).toHaveBeenCalledWith('Could not record last login', 'auth', expect.objectContaining({ userId: 'u1' }));
  });

  it('does not stamp a failed login', async () => {
    db.user.findUnique.mockResolvedValue(account({ passwordHash: 'hash:other' }));
    const res = await login(loginRequest());
    expect(res.status).toBe(401);
    expect(db.user.update).not.toHaveBeenCalled();
  });
});

describe('passkey sign-in', () => {
  async function signIn() {
    const optionsRes = await passkeyOptions(new NextRequest('http://localhost/api/auth/passkey/authenticate'));
    const challengeCookie = optionsRes.cookies.get('passkey_challenge_token')!.value;
    return passkeyAuth(
      new NextRequest('http://localhost/api/auth/passkey/authenticate', {
        method: 'POST',
        body: JSON.stringify({ id: 'cred', rawId: Buffer.from('cred').toString('base64url'), response: {}, type: 'public-key' }),
        headers: { 'content-type': 'application/json', cookie: `passkey_challenge_token=${challengeCookie}` },
      })
    );
  }

  const credential = (user: Record<string, unknown>) => ({
    id: 'pk1',
    credentialId: Buffer.from('cred'),
    publicKey: Buffer.from('key'),
    counter: 1,
    transports: [],
    revokedAt: null,
    user: { id: 'u1', email: 'pat@example.com', role: 'GLOBAL_ADMIN', requirePasskey: true, deletedAt: null, suspendedAt: null, ...user },
  });

  it('stamps lastLoginAt on success', async () => {
    db.passkeyCredential.findUnique.mockResolvedValue(credential({}));
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { lastLoginAt: expect.any(Date) } });
  });

  it('still signs in when the stamp fails', async () => {
    db.passkeyCredential.findUnique.mockResolvedValue(credential({}));
    db.user.update.mockRejectedValue(new Error('db down'));
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(res.cookies.get('campaignsites_session')?.value).toBeTruthy();
  });

  it.each([['suspended', { suspendedAt: new Date() }], ['deleted', { deletedAt: new Date() }]])(
    'refuses a %s account and stamps nothing',
    async (_label, state) => {
      db.passkeyCredential.findUnique.mockResolvedValue(credential(state));
      const res = await signIn();
      expect(res.status).toBe(401);
      expect(res.cookies.get('campaignsites_session')).toBeUndefined();
      expect(db.user.update).not.toHaveBeenCalled();
    }
  );
});

describe('invite signup', () => {
  const signup = () =>
    inviteSignup(
      new NextRequest('http://localhost/api/invites/tok/signup', {
        method: 'POST',
        body: JSON.stringify({ name: 'New Person', password: PASSWORD, confirmPassword: PASSWORD }),
        headers: { 'content-type': 'application/json' },
      }),
      { params: { token: 'tok' } }
    );

  it('stamps lastLoginAt for the account it signs in', async () => {
    const res = await signup();
    expect(res.status).toBe(201);
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'invited-user' }, data: { lastLoginAt: expect.any(Date) } });
  });

  it('still signs in when the stamp fails', async () => {
    db.user.update.mockRejectedValue(new Error('db down'));
    const res = await signup();
    expect(res.status).toBe(201);
    expect(res.cookies.get('campaignsites_session')?.value).toBeTruthy();
  });
});

describe('sessions of suspended or deleted users', () => {
  it('accepts an active user', async () => {
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, deletedAt: null, suspendedAt: null });
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toEqual({ userId: 'u1', method: 'password', deviceId: null });
  });

  it('refuses a suspended user', async () => {
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, deletedAt: null, suspendedAt: new Date() });
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toBeNull();
  });

  it('refuses a deleted user', async () => {
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, deletedAt: new Date(), suspendedAt: null });
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toBeNull();
  });

  it('reads both states in the same lookup', async () => {
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, deletedAt: null, suspendedAt: null });
    await parseAndVerifySessionToken(createSessionToken('u1'));
    expect(db.user.findUnique).toHaveBeenCalledTimes(1);
    expect(db.user.findUnique.mock.calls[0][0].select).toEqual({ passwordChangedAt: true, sessionsRevokedAt: true, deletedAt: true, suspendedAt: true, requirePasskey: true });
  });

  it('a session from before a suspension stays ended once the account is reinstated; one after is fine', async () => {
    const before = createSessionToken('u1');
    const revoked = new Date(Date.now() + 1_000);
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, sessionsRevokedAt: revoked, deletedAt: null, suspendedAt: null });
    expect(await parseAndVerifySessionToken(before)).toBeNull();
    expect(await parseAndVerifySessionToken(before, revoked.getTime() + 60_000)).toBeNull();
    // Issued once it was revoked: a fresh sign-in after reinstatement.
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: null, sessionsRevokedAt: new Date(Date.now() - 60_000), deletedAt: null, suspendedAt: null });
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).not.toBeNull();
  });

  it('fails closed when the lookup fails', async () => {
    db.user.findUnique.mockRejectedValue(new Error('db down'));
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toBeNull();
  });
});
