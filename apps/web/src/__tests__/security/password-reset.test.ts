/**
 * @jest-environment node
 *
 * Password reset by email: /api/auth/forgot-password issues a one-hour,
 * single-use link (only its hash stored) and /api/auth/reset-password spends
 * it. The public route must not reveal whether an account exists.
 */
import { NextRequest } from 'next/server';

type Token = { id: string; userId: string; tokenHash: string; expiresAt: Date; usedAt: Date | null; requestedBy: string | null; createdAt: Date };
type User = { id: string; email: string; name: string | null; passwordHash: string; passwordChangedAt: Date | null; deletedAt: Date | null; suspendedAt: Date | null };

const users: User[] = [];
let tokens: Token[] = [];

const matches = (t: Token, where: any) =>
  (where.id === undefined || t.id === where.id) &&
  (where.userId === undefined || t.userId === where.userId) &&
  (where.usedAt === undefined || t.usedAt === where.usedAt) &&
  (where.expiresAt?.gt === undefined || t.expiresAt > where.expiresAt.gt) &&
  (where.createdAt?.gt === undefined || t.createdAt > where.createdAt.gt);

const db: any = {
  user: {
    findUnique: jest.fn(async ({ where }: any) => users.find((u) => (where.email ? u.email === where.email : u.id === where.id)) ?? null),
    update: jest.fn(async ({ where, data }: any) => Object.assign(users.find((u) => u.id === where.id)!, data)),
  },
  passwordResetToken: {
    count: jest.fn(async ({ where }: any) => tokens.filter((t) => matches(t, where)).length),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `t${tokens.length + 1}`, usedAt: null, createdAt: new Date(), ...data };
      tokens.push(row);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = tokens.filter((t) => matches(t, where));
      hit.forEach((t) => Object.assign(t, data));
      return { count: hit.length };
    }),
    findUnique: jest.fn(async ({ where }: any) => {
      const t = tokens.find((x) => x.tokenHash === where.tokenHash);
      if (!t) return null;
      const u = users.find((x) => x.id === t.userId)!;
      return { ...t, user: { email: u.email, deletedAt: u.deletedAt, suspendedAt: u.suspendedAt } };
    }),
  },
  emailTemplate: { upsert: jest.fn() },
  $transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(db) : Promise.all(arg))),
};

const send = jest.fn();
const pending: Promise<unknown>[] = [];
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/email-service', () => ({ emailService: { send: (...a: unknown[]) => send(...a) } }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => pending.push(p) }));

import { hashPassword, verifyPassword } from '@/lib/password-hash';
import { hashResetToken, RESET_MAX_PER_WINDOW } from '@/lib/password-reset';
import { POST as forgot } from '@/app/api/auth/forgot-password/route';
import { POST as reset } from '@/app/api/auth/reset-password/route';

const post = (handler: (r: NextRequest) => Promise<Response>, path: string, body: unknown) =>
  handler(new NextRequest(`http://x${path}`, { method: 'POST', body: JSON.stringify(body) }));

async function requestLink(email: string) {
  const res = await post(forgot, '/api/auth/forgot-password', { email });
  await Promise.all(pending.splice(0));
  return res;
}

/** The raw token from the last email sent. */
const lastLinkToken = () => {
  const link: string = send.mock.calls.at(-1)[0].variables.resetLink;
  return new URL(link).searchParams.get('token')!;
};

const STRONG = 'N3w-Passw0rd!';

beforeEach(async () => {
  jest.clearAllMocks();
  send.mockResolvedValue({ messageId: 'm1', logId: 'l1' });
  tokens = [];
  users.splice(0, users.length, {
    id: 'u1',
    email: 'ann@example.com',
    name: 'Ann',
    passwordHash: await hashPassword('Old-Passw0rd!'),
    passwordChangedAt: null,
    deletedAt: null,
    suspendedAt: null,
  });
});

describe('forgot-password', () => {
  it('emails a link to the account and stores only its hash', async () => {
    const res = await requestLink('  Ann@Example.com ');
    expect(res.status).toBe(200);

    expect(send).toHaveBeenCalledTimes(1);
    const [{ templateKey, recipient, variables, secretVariables }] = send.mock.calls[0];
    expect(templateKey).toBe('password-reset');
    expect(recipient).toBe('ann@example.com');
    expect(secretVariables).toEqual(['resetLink']);
    expect(variables.resetLink).toMatch(/^https:\/\/campaign-sites\.com\/reset-password\?token=[A-Za-z0-9_-]{43}$/);

    const raw = lastLinkToken();
    expect(tokens).toHaveLength(1);
    expect(tokens[0].tokenHash).toBe(hashResetToken(raw));
    expect(JSON.stringify(tokens)).not.toContain(raw);
    expect(tokens[0].expiresAt.getTime() - Date.now()).toBeGreaterThan(59 * 60 * 1000);
  });

  it('answers the same for an address with no account, and sends nothing', async () => {
    const known = await (await requestLink('ann@example.com')).json();
    const unknown = await (await requestLink('nobody@example.com')).json();
    expect(unknown).toEqual(known);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing to a suspended account', async () => {
    users[0].suspendedAt = new Date();
    expect((await requestLink('ann@example.com')).status).toBe(200);
    expect(send).not.toHaveBeenCalled();
  });

  it('caps links per account so the form cannot flood an inbox', async () => {
    for (let i = 0; i < RESET_MAX_PER_WINDOW + 2; i++) await requestLink('ann@example.com');
    expect(send).toHaveBeenCalledTimes(RESET_MAX_PER_WINDOW);
  });

  it('rejects a malformed address', async () => {
    expect((await requestLink('not-an-email')).status).toBe(400);
  });
});

describe('reset-password', () => {
  it('sets the new password once, and the link then stops working', async () => {
    await requestLink('ann@example.com');
    const token = lastLinkToken();

    const ok = await post(reset, '/api/auth/reset-password', { token, password: STRONG, confirmPassword: STRONG });
    expect(ok.status).toBe(200);
    expect(await verifyPassword(STRONG, users[0].passwordHash)).toBe(true);
    expect(users[0].passwordChangedAt).toBeInstanceOf(Date);

    const again = await post(reset, '/api/auth/reset-password', { token, password: 'An0ther-one!', confirmPassword: 'An0ther-one!' });
    expect(again.status).toBe(400);
    expect((await again.json()).code).toBe('invalid_link');
    expect(await verifyPassword(STRONG, users[0].passwordHash)).toBe(true);
  });

  it('only the newest link works', async () => {
    await requestLink('ann@example.com');
    const first = lastLinkToken();
    await requestLink('ann@example.com');

    const res = await post(reset, '/api/auth/reset-password', { token: first, password: STRONG, confirmPassword: STRONG });
    expect((await res.json()).code).toBe('invalid_link');
  });

  it('refuses an expired link', async () => {
    await requestLink('ann@example.com');
    tokens[0].expiresAt = new Date(Date.now() - 1000);
    const res = await post(reset, '/api/auth/reset-password', { token: lastLinkToken(), password: STRONG, confirmPassword: STRONG });
    expect((await res.json()).code).toBe('invalid_link');
  });

  it('refuses a password the policy rejects, and keeps the link usable', async () => {
    await requestLink('ann@example.com');
    const token = lastLinkToken();
    const weak = await post(reset, '/api/auth/reset-password', { token, password: 'short', confirmPassword: 'short' });
    expect(weak.status).toBe(400);
    expect((await weak.json()).code).toBe('weak_password');

    const ok = await post(reset, '/api/auth/reset-password', { token, password: STRONG, confirmPassword: STRONG });
    expect(ok.status).toBe(200);
  });

  it('refuses a password with edge spaces, which login could never match, and keeps the link usable', async () => {
    await requestLink('ann@example.com');
    const token = lastLinkToken();
    const spaced = await post(reset, '/api/auth/reset-password', { token, password: `${STRONG} `, confirmPassword: `${STRONG} ` });
    expect(spaced.status).toBe(400);
    expect((await spaced.json()).code).toBe('whitespace');
    expect((await post(reset, '/api/auth/reset-password', { token, password: STRONG, confirmPassword: STRONG })).status).toBe(200);
  });

  it('emails the owner that the password was reset, without the new password', async () => {
    await requestLink('ann@example.com');
    await post(reset, '/api/auth/reset-password', { token: lastLinkToken(), password: STRONG, confirmPassword: STRONG });
    const notice = send.mock.calls.at(-1)[0];
    expect(notice).toMatchObject({ templateKey: 'password-changed', recipient: 'ann@example.com', variables: { how: 'reset' } });
    expect(notice.variables.resetLink).toMatch(/\/forgot-password$/);
    expect(JSON.stringify(notice)).not.toContain(STRONG);
  });

  it('refuses mismatched passwords and unknown tokens', async () => {
    const mismatch = await post(reset, '/api/auth/reset-password', { token: 'x', password: STRONG, confirmPassword: `${STRONG}x` });
    expect(mismatch.status).toBe(400);
    const unknown = await post(reset, '/api/auth/reset-password', { token: 'nope', password: STRONG, confirmPassword: STRONG });
    expect((await unknown.json()).code).toBe('invalid_link');
  });
});
