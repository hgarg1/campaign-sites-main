/**
 * @jest-environment node
 *
 * MOB-27: the platform-admin workspace's guard (lib/mobile-admin). Only an app
 * session, of an account holding mobile_admin:access, signed in with a passkey,
 * with the action's own claim; refusals are 403 with a code (a 401 signs the app
 * out), and audited. Every /api/mobile/admin handler goes through it.
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      status: init?.status ?? 200,
      body,
      headers: init?.headers ?? {},
    }),
  },
}));
const mockDeviceFind = jest.fn();
const mockCredentialFind = jest.fn();
jest.mock('@/lib/database', () => ({
  prisma: {
    mobileDevice: { findFirst: (...a: unknown[]) => mockDeviceFind(...a) },
    passkeyCredential: { findFirst: (...a: unknown[]) => mockCredentialFind(...a) },
  },
}));
// React's request cache exists only under the server build; a plain function here.
jest.mock('react', () => ({ ...jest.requireActual('react'), cache: <T,>(fn: T) => fn }));
const mockSession = jest.fn();
jest.mock('@/lib/request-session', () => ({ getRequestSession: (...a: unknown[]) => mockSession(...a) }));
const mockPermissions = jest.fn();
jest.mock('@/lib/rbac', () => ({
  ...jest.requireActual('@/lib/rbac'),
  resolveSystemAdminPermissions: (...a: unknown[]) => mockPermissions(...a),
}));
const mockAudit = jest.fn();
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => mockAudit(...a) }));

import { CAPABILITY_CLAIMS, MOBILE_ADMIN_ACCESS, requireMobileAdmin } from '@/lib/mobile-admin';
import { GET as me } from '@/app/api/mobile/admin/me/route';

type Res = { status: number; body: { code?: string; access?: string; can?: string[] } };
const request = {} as never;
const APP = { userId: 'u1', method: 'passkey', channel: 'mobile', deviceId: 'd1' };
const perms = (allowed: string[], denied: string[] = []) => ({ allowedClaims: allowed, deniedClaims: denied });
const USERS = 'system_admin_portal:users:read';

beforeEach(() => {
  mockSession.mockReset();
  mockPermissions.mockReset();
  mockAudit.mockReset();
  // The session signed in with passkey pk1, still live.
  mockDeviceFind.mockReset().mockResolvedValue({ passkeyCredentialId: 'pk1' });
  mockCredentialFind.mockReset().mockResolvedValue({ id: 'pk1' });
});

describe('requireMobileAdmin', () => {
  it('reads app sessions (the routes opt in to them)', async () => {
    mockSession.mockResolvedValue(null);
    await requireMobileAdmin(request, USERS);
    expect(mockSession).toHaveBeenCalledWith(request, { allowMobile: true });
  });

  it('no session: 401, so the app knows it is signed out', async () => {
    mockSession.mockResolvedValue(null);
    const auth = await requireMobileAdmin(request, USERS);
    expect(auth.ok).toBe(false);
    expect(!auth.ok && (auth.error as unknown as Res).status).toBe(401);
  });

  it('a web session is refused: these routes are no second door into the admin API', async () => {
    mockSession.mockResolvedValue({ ...APP, channel: 'web', deviceId: null });
    mockPermissions.mockResolvedValue(perms(['system_admin_portal:*']));
    const auth = await requireMobileAdmin(request, USERS);
    expect(!auth.ok && (auth.error as unknown as Res)).toMatchObject({ status: 403, body: { code: 'app_only' } });
  });

  it.each([
    ['no mobile admin access', perms([USERS]), 'passkey', 'no_mobile_admin_access'],
    ['access denied by an override', perms(['system_admin_portal:*'], [MOBILE_ADMIN_ACCESS]), 'passkey', 'no_mobile_admin_access'],
    ['a password session', perms([MOBILE_ADMIN_ACCESS, USERS]), 'password', 'passkey_required'],
    ['the action’s claim missing', perms([MOBILE_ADMIN_ACCESS]), 'passkey', 'missing_claim'],
    ['the action’s claim denied', perms(['system_admin_portal:*'], [USERS]), 'passkey', 'missing_claim'],
  ])('%s: 403 with its code, audited with the device', async (_, permissions, method, code) => {
    mockSession.mockResolvedValue({ ...APP, method });
    mockPermissions.mockResolvedValue(permissions);
    const auth = await requireMobileAdmin(request, USERS);
    expect(!auth.ok && (auth.error as unknown as Res)).toMatchObject({ status: 403, body: { code } });
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACCESS_DENIED', performedBy: 'u1', status: 'failure', changes: { channel: 'mobile', deviceId: 'd1' } }),
    );
  });

  it('for want of the claim, audits as the action’s web route does when told (MOB-31)', async () => {
    mockSession.mockResolvedValue({ ...APP, method: 'passkey' });
    mockPermissions.mockResolvedValue(perms([MOBILE_ADMIN_ACCESS]));
    await requireMobileAdmin(request, USERS, { action: 'SUSPEND_USER_DENIED', resourceType: 'User', resourceId: 'u9', resourceName: 'User u9' });
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SUSPEND_USER_DENIED', resourceType: 'User', resourceId: 'u9', errorMessage: 'Mobile admin: missing_claim', changes: { channel: 'mobile', deviceId: 'd1' } }),
    );
  });

  it('a password session of a non-admin hears only that it has no access, and isn’t logged', async () => {
    mockSession.mockResolvedValue({ ...APP, method: 'password' });
    mockPermissions.mockResolvedValue(perms([]));
    const auth = await requireMobileAdmin(request, USERS);
    expect(!auth.ok && (auth.error as unknown as Res).body.code).toBe('no_mobile_admin_access');
    // Any campaign user's app polling these routes can't bury the admins' entries.
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it.each([
    ['the passkey it signed in with was revoked', () => mockCredentialFind.mockResolvedValue(null)],
    ['it signed in before the passkey was recorded', () => mockDeviceFind.mockResolvedValue({ passkeyCredentialId: null })],
  ])('a passkey session whose %s must sign in with a passkey again', async (_, arrange) => {
    arrange();
    mockSession.mockResolvedValue(APP);
    mockPermissions.mockResolvedValue(perms(['system_admin_portal:*']));
    const auth = await requireMobileAdmin(request, USERS);
    expect(!auth.ok && (auth.error as unknown as Res).body.code).toBe('passkey_required');
  });

  it('checks the passkey is this person’s, on this live device', async () => {
    mockSession.mockResolvedValue(APP);
    mockPermissions.mockResolvedValue(perms(['system_admin_portal:*']));
    await requireMobileAdmin(request, USERS);
    expect(mockDeviceFind).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'd1', userId: 'u1', revokedAt: null } }));
    expect(mockCredentialFind).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'pk1', userId: 'u1', revokedAt: null } }));
  });

  it('admits a Global_Admin (system_admin_portal:*) on a passkey app session', async () => {
    mockSession.mockResolvedValue(APP);
    mockPermissions.mockResolvedValue(perms(['system_admin_portal:*']));
    const auth = await requireMobileAdmin(request, USERS);
    expect(auth).toMatchObject({ ok: true, userId: 'u1', deviceId: 'd1' });
    expect(mockAudit).not.toHaveBeenCalled();
  });
});

describe('GET /api/mobile/admin/me', () => {
  it.each([
    [perms([]), 'passkey', { access: 'none', can: [] }],
    [perms([MOBILE_ADMIN_ACCESS, USERS]), 'password', { access: 'passkey_required', can: [] }],
    [perms([MOBILE_ADMIN_ACCESS, USERS, 'system_admin_portal:users:suspend']), 'passkey', { access: 'granted', can: ['users', 'suspendUsers'] }],
  ])('answers about the caller only', async (permissions, method, body) => {
    mockSession.mockResolvedValue({ ...APP, method });
    mockPermissions.mockResolvedValue(permissions);
    const res = (await me(request)) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body });
  });

  it('a Global_Admin may do everything the app offers', async () => {
    mockSession.mockResolvedValue(APP);
    mockPermissions.mockResolvedValue(perms(['system_admin_portal:*']));
    const res = (await me(request)) as unknown as Res;
    expect(res.body.can).toEqual(Object.keys(CAPABILITY_CLAIMS));
  });

  it('refuses a web session', async () => {
    mockSession.mockResolvedValue({ ...APP, channel: 'web', deviceId: null });
    expect(((await me(request)) as unknown as Res).status).toBe(403);
  });
});

describe('the claim', () => {
  const ROOT = process.cwd();
  const catalogue = fs.readFileSync(path.join(ROOT, 'config/system-admin-portal-claims.json'), 'utf8');
  const migration = fs.readFileSync(
    path.join(ROOT, '../../packages/database/prisma/migrations/20261210230000_mobile_admin_access_claim/migration.sql'),
    'utf8',
  );

  it('is in the catalogue, created by the migration and granted to Global_Admin only', () => {
    expect(catalogue).toContain(`"claim": "${MOBILE_ADMIN_ACCESS}"`);
    expect(migration).toContain(`'${MOBILE_ADMIN_ACCESS}', '`);
    const grant = migration.slice(migration.indexOf('INSERT INTO "system_admin_role_permissions"'));
    expect(grant).toContain(`'${MOBILE_ADMIN_ACCESS}'`);
    expect(grant.match(/r\.name = '[^']+'/g)).toEqual([`r.name = 'Global_Admin'`]);
    expect(migration.match(/ON CONFLICT/g)).toHaveLength(2);
  });

  it('every capability maps to a claim in the catalogue', () => {
    for (const claim of Object.values(CAPABILITY_CLAIMS)) expect(catalogue).toContain(`"claim": "${claim}"`);
  });
});

describe('every /api/mobile/admin handler is guarded', () => {
  const DIR = path.join(process.cwd(), 'src/app/api/mobile/admin');
  const routes = (function find(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? find(full) : e.name === 'route.ts' ? [full] : [];
    });
  })(DIR);
  // me/route.ts answers about the caller only, through the same reader.
  const SELF = [path.join('me', 'route.ts')];

  it('finds the routes', () => expect(routes.length).toBeGreaterThan(0));

  it.each(routes.map((r) => [path.relative(DIR, r), r]))('%s', (rel, file) => {
    const source = fs.readFileSync(file, 'utf8');
    const marks = [...source.matchAll(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(/g)];
    expect(marks.length).toBeGreaterThan(0);
    marks.forEach((m, i) => {
      const body = source.slice(m.index, marks[i + 1]?.index ?? source.length);
      const guard = SELF.includes(rel) ? /readMobileAdminAccess\(/ : /requireMobileAdmin\(/;
      expect([m[1], guard.test(body)]).toEqual([m[1], true]);
    });
  });
});
