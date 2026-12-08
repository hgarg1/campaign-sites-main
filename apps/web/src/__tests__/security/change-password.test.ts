/**
 * @jest-environment node
 *
 * Changing your own password: the configured policy is enforced (it used to
 * check only length), the new password is never silently trimmed, the current
 * one is required except on a temporary password, and the new one must differ.
 * Wrong current passwords are limited, the device that changed it gets a fresh
 * session (every older one is refused), and the owner is emailed.
 */
const db = {
  user: { findUnique: jest.fn(), update: jest.fn() },
  systemConfig: { findUnique: jest.fn() },
  passwordHistory: { findMany: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
};
let cookie: string | undefined = 'session';
jest.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined) }), headers: async () => ({ get: () => null }) }));
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/session-auth', () => ({
  parseAndVerifySessionToken: async (t: string) => (t === 'session' ? { userId: 'u1' } : null),
  createSessionToken: () => 'fresh-session',
  SESSION_MAX_AGE_SECONDS: 604800,
}));
jest.mock('@/lib/auth-throttle', () => ({
  checkThrottle: jest.fn(async () => ({ limited: false })),
  recordFailure: jest.fn(),
  clearFailures: jest.fn(),
  clientIp: () => '203.0.113.9',
  retryMessage: (s: number) => `Too many attempts. Try again in ${Math.ceil(s / 60)} minutes, or reset your password by email.`,
}));
jest.mock('@/lib/password-notice', () => ({ notifyPasswordChanged: jest.fn(async () => true) }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/password-hash', () => ({
  // "hash:<password>" stands in for a real hash.
  hashPassword: async (p: string) => `hash:${p}`,
  verifyPassword: async (p: string, h: string) => h === `hash:${p}`,
}));

import { POST } from '@/app/api/auth/change-password/route';
import { checkThrottle, clearFailures, recordFailure } from '@/lib/auth-throttle';
import { notifyPasswordChanged } from '@/lib/password-notice';
import { clearSecurityConfigCache } from '@/lib/security-config';

/** The security rules as the admin settings page saved them. */
const stored = (value: unknown) => {
  db.systemConfig.findUnique.mockResolvedValue({ value });
  clearSecurityConfigCache();
};

const STRONG = 'Correct-Horse-9';
const user = { id: 'u1', email: 'jordan@example.com', name: 'Jordan', passwordHash: 'hash:Old-Password-1', passwordChangedAt: new Date('2026-11-01'), deletedAt: null, suspendedAt: null };
const post = async (body: Record<string, unknown>) => {
  const res = await POST(new Request('https://web.test/api/auth/change-password', { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
};
const change = (newPassword: string, currentPassword = 'Old-Password-1', confirmPassword = newPassword) =>
  post({ currentPassword, newPassword, confirmPassword });

beforeEach(() => {
  jest.clearAllMocks();
  cookie = 'session';
  delete process.env.PASSWORD_POLICY_JSON;
  delete process.env.NEXT_PUBLIC_PASSWORD_POLICY_JSON;
  db.user.findUnique.mockResolvedValue(user);
  db.user.update.mockResolvedValue({});
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.passwordHistory.findMany.mockResolvedValue([]);
  clearSecurityConfigCache();
});

it('changes the password, keeps this device signed in, and tells the owner', async () => {
  const res = await change(STRONG);
  expect(res.status).toBe(200);
  expect(res.body.passwordChangedAt).toEqual(expect.any(String));
  expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { passwordHash: `hash:${STRONG}`, passwordChangedAt: expect.any(Date) } });
  expect(res.cookie).toContain('campaignsites_session=fresh-session');
  expect(res.cookie).toMatch(/HttpOnly/i);
  expect(notifyPasswordChanged).toHaveBeenCalledWith(expect.objectContaining({ email: 'jordan@example.com' }), 'changed', expect.any(Date));
  expect(clearFailures).toHaveBeenCalledWith('change_password', 'u1');
});

it('limits wrong current passwords, counting each one', async () => {
  expect((await change(STRONG, 'Not-It-123')).body.code).toBe('wrong_current');
  expect(recordFailure).toHaveBeenCalledWith('change_password', 'u1', '203.0.113.9');
  (checkThrottle as jest.Mock).mockResolvedValueOnce({ limited: true, retryAfterSeconds: 600 });
  const res = await change(STRONG);
  expect(res).toMatchObject({ status: 429, body: { code: 'throttled' } });
  expect(res.body.error).toContain('10 minutes');
  expect(db.user.update).not.toHaveBeenCalled();
});

it('enforces the configured policy, not just a length', async () => {
  const res = await change('lowercaseonly1');
  expect(res).toMatchObject({ status: 400, body: { code: 'weak_password' } });
  expect(res.body.requirements).toContain('One special character');
  // The policy the settings page saved, not one fixed in code.
  stored({ password: { minLength: 20 } });
  const longer = await change(STRONG);
  expect(longer.body.code).toBe('weak_password');
  expect(longer.body.requirements).toContain('At least 20 characters');
  expect(db.user.update).not.toHaveBeenCalled();
});

it('refuses an earlier password while history is remembered, and keeps the one replaced', async () => {
  stored({ password: { historyCount: 3 } });
  db.passwordHistory.findMany.mockResolvedValueOnce([{ passwordHash: 'hash:Older-Password-2' }]);
  expect((await change('Older-Password-2')).body.code).toBe('reused_password');
  expect(db.user.update).not.toHaveBeenCalled();

  db.passwordHistory.findMany.mockResolvedValue([]);
  expect((await change(STRONG)).status).toBe(200);
  expect(db.passwordHistory.create).toHaveBeenCalledWith({ data: { userId: 'u1', passwordHash: 'hash:Old-Password-1' } });
});

it('remembers nothing while the history setting is off', async () => {
  expect((await change(STRONG)).status).toBe(200);
  expect(db.passwordHistory.findMany).not.toHaveBeenCalled();
  expect(db.passwordHistory.create).not.toHaveBeenCalled();
});

it('refuses a new password with edge spaces instead of trimming it', async () => {
  expect((await change(` ${STRONG}`)).body.code).toBe('whitespace');
  expect((await change(`${STRONG} `)).body.code).toBe('whitespace');
  expect(db.user.update).not.toHaveBeenCalled();
});

it('needs the current password, and the right one', async () => {
  expect((await change(STRONG, '')).body.code).toBe('current_required');
  expect((await change(STRONG, 'Not-It-123')).body.code).toBe('wrong_current');
  // Trimmed, as login trims what is typed.
  expect((await change(STRONG, ' Old-Password-1 ')).status).toBe(200);
});

it('does not ask for a temporary password', async () => {
  db.user.findUnique.mockResolvedValue({ ...user, passwordChangedAt: null });
  expect((await change(STRONG, '')).status).toBe(200);
});

it('refuses the current password as the new one', async () => {
  db.user.findUnique.mockResolvedValue({ ...user, passwordHash: `hash:${STRONG}` });
  expect((await change(STRONG, STRONG)).body.code).toBe('same_password');
});

it('refuses a mismatched confirmation', async () => {
  expect((await change(STRONG, 'Old-Password-1', `${STRONG}x`)).body.code).toBe('mismatch');
});

it('refuses no session, and a suspended or deleted account', async () => {
  cookie = undefined;
  expect((await change(STRONG)).status).toBe(401);
  cookie = 'session';
  db.user.findUnique.mockResolvedValue({ ...user, suspendedAt: new Date() });
  expect((await change(STRONG)).status).toBe(401);
  expect(db.user.update).not.toHaveBeenCalled();
});
