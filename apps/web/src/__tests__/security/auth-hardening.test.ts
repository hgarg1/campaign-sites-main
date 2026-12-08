/**
 * @jest-environment node
 *
 * Sessions end: a token older than the cookie's 7 days is refused, and so is
 * one issued before the account's last password change, which is how a change
 * or a reset signs out every other device. Password guessing is limited at
 * login and at password change, counted by hashed email or account and IP.
 */
import { NextRequest } from 'next/server';

type Failure = { id: string; kind: string; subject: string; ip: string | null; createdAt: Date };
let failures: Failure[] = [];
let clock = Date.now();

const keep = (f: Failure, where: any) =>
  (where.kind === undefined || f.kind === where.kind) &&
  (where.subject === undefined || f.subject === where.subject) &&
  (where.ip === undefined || f.ip === where.ip) &&
  (where.createdAt?.gt === undefined || f.createdAt > where.createdAt.gt) &&
  (where.createdAt?.lt === undefined || f.createdAt < where.createdAt.lt);

const db: any = {
  user: { findUnique: jest.fn() },
  authFailure: {
    findMany: jest.fn(async ({ where, take }: any) =>
      failures
        .filter((f) => keep(f, where))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, take),
    ),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `f${failures.length}`, createdAt: new Date(clock), ip: null, ...data };
      failures.push(row);
      return row;
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      const before = failures.length;
      failures = failures.filter((f) => !keep(f, where));
      return { count: before - failures.length };
    }),
  },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/password-hash', () => ({ verifyPassword: async (p: string, h: string) => h === `hash:${p}` }));

import { createSessionToken, parseAndVerifySessionToken, SESSION_MAX_AGE_SECONDS } from '@/lib/session-auth';
import { checkThrottle, LIMITS, recordFailure, clearFailures, THROTTLE_WINDOW_MS } from '@/lib/auth-throttle';
import { POST as login } from '@/app/api/auth/login/route';

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  jest.clearAllMocks();
  failures = [];
  clock = Date.now();
  db.user.findUnique.mockResolvedValue({ passwordChangedAt: null });
});

describe('sessions', () => {
  it('accepts a fresh token', async () => {
    expect(await parseAndVerifySessionToken(createSessionToken('u1'))).toEqual({ userId: 'u1', method: 'password', deviceId: null });
  });

  it('refuses a token issued before the last password change, and accepts one issued after', async () => {
    const before = createSessionToken('u1');
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: new Date(Date.now() + 5) });
    expect(await parseAndVerifySessionToken(before)).toBeNull();
    // The change came a minute before this token was issued (a 1 ms margin failed on slow runners).
    const changedAt = new Date(Date.now() - 60_000);
    const after = createSessionToken('u1');
    db.user.findUnique.mockResolvedValue({ passwordChangedAt: changedAt });
    expect(await parseAndVerifySessionToken(after)).toEqual({ userId: 'u1', method: 'password', deviceId: null });
  });

  it('expires after the cookie’s lifetime, even if the cookie is kept', async () => {
    const token = createSessionToken('u1');
    expect(await parseAndVerifySessionToken(token, Date.now() + SESSION_MAX_AGE_SECONDS * 1000 - 60_000)).toEqual({ userId: 'u1', method: 'password', deviceId: null });
    expect(await parseAndVerifySessionToken(token, Date.now() + SESSION_MAX_AGE_SECONDS * 1000 + 60_000)).toBeNull();
  });

  it('refuses a forged token, a deleted account, and fails closed when the account cannot be read', async () => {
    const token = createSessionToken('u1');
    const forged = Buffer.from(Buffer.from(token, 'base64url').toString().replace(/^u1:/, 'u2:')).toString('base64url');
    expect(await parseAndVerifySessionToken(forged)).toBeNull();
    db.user.findUnique.mockResolvedValue(null);
    expect(await parseAndVerifySessionToken(token)).toBeNull();
    db.user.findUnique.mockRejectedValue(new Error('db down'));
    expect(await parseAndVerifySessionToken(token)).toBeNull();
  });
});

describe('the throttle', () => {
  it('limits wrong current passwords per account, then lets them try again once the window passes', async () => {
    for (let i = 0; i < LIMITS.change_password.perSubject; i++) await recordFailure('change_password', 'u1', null, clock);
    const limited = await checkThrottle('change_password', 'u1', null, clock);
    expect(limited).toEqual({ limited: true, retryAfterSeconds: THROTTLE_WINDOW_MS / 1000 });
    expect(await checkThrottle('change_password', 'u2', null, clock)).toEqual({ limited: false });
    expect(await checkThrottle('change_password', 'u1', null, clock + THROTTLE_WINDOW_MS + 1)).toEqual({ limited: false });
  });

  it('limits login per email and IP, and per email from anywhere', async () => {
    for (let i = 0; i < LIMITS.login.perSubjectAndIp; i++) await recordFailure('login', 'Ann@Example.com ', '198.51.100.1', clock);
    expect((await checkThrottle('login', 'ann@example.com', '198.51.100.1', clock)).limited).toBe(true);
    expect((await checkThrottle('login', 'ann@example.com', '198.51.100.2', clock)).limited).toBe(false);
    for (let i = 0; i < LIMITS.login.perSubject; i++) await recordFailure('login', 'ann@example.com', `10.0.0.${i}`, clock);
    expect((await checkThrottle('login', 'ann@example.com', '198.51.100.2', clock)).limited).toBe(true);
  });

  it('keeps no email or IP in the clear, and forgets failures after a day', async () => {
    const today = clock;
    clock = today - 2 * DAY;
    await recordFailure('login', 'ann@example.com', '198.51.100.1', clock);
    clock = today;
    await recordFailure('login', 'ann@example.com', '198.51.100.1', clock);
    expect(failures).toHaveLength(1);
    expect(JSON.stringify(failures)).not.toMatch(/ann|198\.51/);
  });

  it('clears an IP’s failures after a successful login', async () => {
    await recordFailure('login', 'ann@example.com', '198.51.100.1', clock);
    await recordFailure('login', 'ann@example.com', '198.51.100.2', clock);
    await clearFailures('login', 'ann@example.com', '198.51.100.1');
    expect(failures).toHaveLength(1);
  });

  it('lets the attempt through if the table cannot be read', async () => {
    db.authFailure.findMany.mockRejectedValueOnce(new Error('db down'));
    expect(await checkThrottle('login', 'ann@example.com', null)).toEqual({ limited: false });
  });
});

describe('login', () => {
  const attempt = (email: string, password: string) =>
    login(new NextRequest('https://web.test/api/auth/login', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.7' }, body: JSON.stringify({ email, password }) }));
  const ann = { id: 'u1', name: 'Ann', email: 'ann@example.com', role: 'USER', passwordHash: 'hash:Right-Passw0rd!', requirePasskey: false, deletedAt: null, suspendedAt: null, passwordChangedAt: new Date('2026-01-01') };

  beforeEach(() => db.user.findUnique.mockImplementation(async ({ where }: any) => (where.email === 'ann@example.com' ? ann : null)));

  it('counts wrong passwords and unknown emails alike, and refuses once limited without checking the password', async () => {
    expect((await attempt('ann@example.com', 'wrong')).status).toBe(401);
    expect((await attempt('nobody@example.com', 'wrong')).status).toBe(401);
    expect(failures).toHaveLength(2);

    for (let i = 1; i < LIMITS.login.perSubjectAndIp; i++) await attempt('ann@example.com', 'wrong');
    db.user.findUnique.mockClear();
    const res = await attempt('ann@example.com', 'Right-Passw0rd!');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toMatch(/^\d+$/);
    expect((await res.json()).code).toBe('throttled');
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it('clears this IP’s failures on success', async () => {
    await attempt('ann@example.com', 'wrong');
    const res = await attempt('ann@example.com', 'Right-Passw0rd!');
    expect(res.status).toBe(200);
    expect(failures).toHaveLength(0);
  });
});
