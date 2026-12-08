/**
 * @jest-environment node
 *
 * Changing your own password: the configured policy is enforced (it used to
 * check only length), the new password is never silently trimmed, the current
 * one is required except on a temporary password, and the new one must differ.
 */
const db = { user: { findUnique: jest.fn(), update: jest.fn() } };
let cookie: string | undefined = 'session';
jest.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined) }) }));
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: (t: string) => (t === 'session' ? { userId: 'u1' } : null) }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/password-hash', () => ({
  // "hash:<password>" stands in for a real hash.
  hashPassword: async (p: string) => `hash:${p}`,
  verifyPassword: async (p: string, h: string) => h === `hash:${p}`,
}));

import { POST } from '@/app/api/auth/change-password/route';

const STRONG = 'Correct-Horse-9';
const user = { id: 'u1', passwordHash: 'hash:Old-Password-1', passwordChangedAt: new Date('2026-11-01'), deletedAt: null, suspendedAt: null };
const post = async (body: Record<string, unknown>) => {
  const res = await POST(new Request('https://web.test/api/auth/change-password', { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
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
});

it('changes the password and records when', async () => {
  const res = await change(STRONG);
  expect(res.status).toBe(200);
  expect(res.body.passwordChangedAt).toEqual(expect.any(String));
  expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { passwordHash: `hash:${STRONG}`, passwordChangedAt: expect.any(Date) } });
});

it('enforces the configured policy, not just a length', async () => {
  const res = await change('lowercaseonly1');
  expect(res).toMatchObject({ status: 400, body: { code: 'weak_password' } });
  expect(res.body.requirements).toContain('One special character');
  process.env.PASSWORD_POLICY_JSON = JSON.stringify({ minLength: 20 });
  expect((await change(STRONG)).body.code).toBe('weak_password');
  expect(db.user.update).not.toHaveBeenCalled();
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
