/**
 * @jest-environment node
 *
 * The sign-in and password rules are set on the admin settings page, within
 * bounds, and every place that enforces one reads it from lib/security-config:
 * the password policy, expiry and history, how long a sign-in lasts, and the
 * attempt limits. They used to be fixed in code and shown read-only.
 */
import { NextRequest } from 'next/server';

const db = {
  systemConfig: { findUnique: jest.fn(), upsert: jest.fn() },
  user: { findUnique: jest.fn() },
  authFailure: { findMany: jest.fn() },
};
const audit = jest.fn();
let canWrite = true;
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn(async () => ({ ok: true, userId: 'admin1' })) }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn(async () => canWrite) }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => audit(...a) }));

import { GET, PUT } from '@/app/api/admin/settings/security/route';
import { checkThrottle } from '@/lib/auth-throttle';
import {
  clearSecurityConfigCache,
  defaultSecurityConfig,
  getSecurityConfig,
  normalizeSecurityConfig,
  passwordExpired,
  SECURITY_BOUNDS,
  securityConfigInput,
  sessionMaxAgeSeconds,
} from '@/lib/security-config';

const put = (body: unknown) =>
  PUT(new NextRequest('https://web.test/api/admin/settings/security', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));

beforeEach(() => {
  jest.clearAllMocks();
  canWrite = true;
  delete process.env.PASSWORD_POLICY_JSON;
  db.systemConfig.findUnique.mockResolvedValue(null);
  db.systemConfig.upsert.mockResolvedValue({});
  db.user.findUnique.mockResolvedValue({ name: 'Avery Admin', email: 'avery@example.com' });
  clearSecurityConfigCache();
});

describe('the stored rules', () => {
  it('default to the rules that were in code', () => {
    expect(defaultSecurityConfig()).toEqual({
      password: { minLength: 8, requireUppercase: true, requireLowercase: true, requireNumber: true, requireSpecial: true, expiryDays: 0, historyCount: 0 },
      session: { maxAgeDays: 7 },
      attempts: { windowMinutes: 15, loginPerEmailAndIp: 10, loginPerEmail: 50, changePasswordPerAccount: 5 },
    });
  });

  it('fill a missing value with its default and clamp one out of bounds', () => {
    const c = normalizeSecurityConfig({ password: { minLength: 2, expiryDays: 9999, requireSpecial: 'yes' }, session: { maxAgeDays: 365 }, attempts: { windowMinutes: 1 } });
    expect(c.password.minLength).toBe(SECURITY_BOUNDS.minLength[0]);
    expect(c.password.expiryDays).toBe(SECURITY_BOUNDS.expiryDays[1]);
    expect(c.password.requireSpecial).toBe(true);
    expect(c.session.maxAgeDays).toBe(SECURITY_BOUNDS.maxAgeDays[1]);
    expect(c.attempts.windowMinutes).toBe(SECURITY_BOUNDS.windowMinutes[0]);
    expect(c.attempts.changePasswordPerAccount).toBe(5);
  });

  it('never let the limit from anywhere fall below the limit from one address', () => {
    expect(normalizeSecurityConfig({ attempts: { loginPerEmailAndIp: 40, loginPerEmail: 20 } }).attempts.loginPerEmail).toBe(40);
  });

  it('are read from the setting, and at their defaults when it cannot be read', async () => {
    db.systemConfig.findUnique.mockResolvedValue({ value: { session: { maxAgeDays: 1 } } });
    expect(await sessionMaxAgeSeconds()).toBe(86_400);
    clearSecurityConfigCache();
    db.systemConfig.findUnique.mockRejectedValue(new Error('down'));
    expect(await getSecurityConfig()).toEqual(defaultSecurityConfig());
  });

  it('expire a password only when expiry is on and it is old enough', async () => {
    const now = Date.parse('2026-12-08T00:00:00Z');
    const old = new Date('2026-09-01T00:00:00Z');
    expect(await passwordExpired(old, now)).toBe(false);
    db.systemConfig.findUnique.mockResolvedValue({ value: { password: { expiryDays: 90 } } });
    clearSecurityConfigCache();
    expect(await passwordExpired(old, now)).toBe(true);
    expect(await passwordExpired(new Date('2026-11-01T00:00:00Z'), now)).toBe(false);
    expect(await passwordExpired(null, now)).toBe(false);
  });

  it('accept only a whole config, in bounds, with nothing extra', () => {
    const ok = defaultSecurityConfig();
    expect(securityConfigInput.safeParse(ok).success).toBe(true);
    expect(securityConfigInput.safeParse({ ...ok, session: { maxAgeDays: 0 } }).success).toBe(false);
    expect(securityConfigInput.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(securityConfigInput.safeParse({ ...ok, attempts: { ...ok.attempts, loginPerEmail: 10, loginPerEmailAndIp: 20 } }).success).toBe(false);
  });
});

describe('GET /api/admin/settings/security', () => {
  it('shows the rules, their defaults and bounds, and who may change them', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.config).toEqual(defaultSecurityConfig());
    expect(body.defaults).toEqual(defaultSecurityConfig());
    expect(body.bounds.maxAgeDays).toEqual([1, 90]);
    expect(body.requirements).toEqual(expect.arrayContaining(['At least 8 characters', 'One special character', 'No space at the start or end']));
    expect(body.always.sessionEndsWhen).toHaveLength(3);
    expect(body).toMatchObject({ updatedAt: null, updatedBy: null, canEdit: true });
  });

  it('says who changed them last, and is read-only without the write permissions', async () => {
    canWrite = false;
    db.systemConfig.findUnique.mockImplementation(async ({ select }: { select: Record<string, boolean> }) =>
      select.value ? { value: { password: { minLength: 14 } } } : { updatedAt: new Date('2026-12-01T10:00:00Z'), updatedByUserId: 'admin2' },
    );
    const body = await (await GET()).json();
    expect(body.config.password.minLength).toBe(14);
    expect(body.requirements).toContain('At least 14 characters');
    expect(body).toMatchObject({ updatedBy: 'Avery Admin', canEdit: false });
  });
});

describe('PUT /api/admin/settings/security', () => {
  const next = () => {
    const c = defaultSecurityConfig();
    c.password.minLength = 12;
    c.password.historyCount = 5;
    c.session.maxAgeDays = 3;
    return c;
  };

  it('saves the rules and audits each change with the reason', async () => {
    const res = await put({ config: next(), justification: 'Security review' });
    expect(res.status).toBe(200);
    expect(db.systemConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'security.settings' }, update: expect.objectContaining({ value: next(), updatedByUserId: 'admin1' }) }));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SECURITY_SETTINGS_UPDATED',
        justification: 'Security review',
        performedBy: 'admin1',
        changes: {
          'password.minLength': { from: 8, to: 12 },
          'password.historyCount': { from: 0, to: 5 },
          'session.maxAgeDays': { from: 7, to: 3 },
        },
      }),
    );
  });

  it('needs a reason', async () => {
    const res = await put({ config: next(), justification: '  ' });
    expect(res.status).toBe(400);
    expect(db.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('refuses a value out of bounds, naming the field', async () => {
    const c = next();
    c.password.minLength = 4;
    const res = await put({ config: c, justification: 'x' });
    expect(res.status).toBe(400);
    expect((await res.json()).field).toBe('password.minLength');
    expect(db.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('needs the settings write permission as well as security write', async () => {
    canWrite = false;
    expect((await put({ config: next(), justification: 'x' })).status).toBe(403);
    expect(db.systemConfig.upsert).not.toHaveBeenCalled();
  });
});

describe('the attempt limits', () => {
  it('count over the configured window, up to the configured limit', async () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    db.systemConfig.findUnique.mockResolvedValue({ value: { attempts: { windowMinutes: 60, loginPerEmail: 20, loginPerEmailAndIp: 3 } } });
    db.authFailure.findMany.mockImplementation(async ({ where, take }: { where: { ip?: string; createdAt: { gt: Date } }; take: number }) => {
      expect(where.createdAt.gt.getTime()).toBe(now - 60 * 60_000);
      // Three failures from this address, half an hour ago.
      return where.ip ? Array.from({ length: Math.min(3, take) }, () => ({ createdAt: new Date(now - 30 * 60_000) })) : [];
    });
    const state = await checkThrottle('login', 'Jordan@Example.com', '203.0.113.9', now);
    expect(state).toEqual({ limited: true, retryAfterSeconds: 30 * 60 });
    expect(db.authFailure.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 20 }));
    expect(db.authFailure.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3 }));
  });
});
