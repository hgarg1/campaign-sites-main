/**
 * @jest-environment node
 *
 * The admin portal's Users area works on real data: the list is filtered and
 * paged in the database, suspend/unsuspend/delete really change the account
 * (with guards against acting on yourself or removing the last global admin),
 * role changes write RBAC assignments, and the detail API returns recorded facts.
 */
import { NextRequest } from 'next/server';

const db: any = {
  user: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
  systemAdmin: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn() },
  systemAdminRole: { findUnique: jest.fn() },
  systemAdminRoleAssignment: { findMany: jest.fn(), create: jest.fn(), deleteMany: jest.fn(), count: jest.fn() },
  website: { findMany: jest.fn() },
  organizationInvite: { findMany: jest.fn() },
  systemAdminAuditLog: { findMany: jest.fn() },
  mobileDevice: { updateMany: jest.fn() },
  $transaction: jest.fn(async (fn: any) => fn(db)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'session' }) }), headers: async () => ({ get: () => null }) }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: jest.fn(async () => ({ userId: 'admin1' })) }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn(async () => true) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn(async () => undefined) }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn(async () => ({ ok: true, userId: 'admin1' })) }));
jest.mock('@/lib/notifications', () => ({ notifyAdmins: jest.fn(async () => undefined) }));

import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { buildUserWhere, UserFilterError } from '@/lib/admin-users';
import { changeUserLifecycle } from '@/lib/admin-user-lifecycle';
import { GET as listUsers } from '@/app/api/admin/users/route';
import { GET as getUser, DELETE as deleteUser } from '@/app/api/admin/users/[id]/route';
import { POST as suspend } from '@/app/api/admin/users/[id]/suspend/route';
import { POST as unsuspend } from '@/app/api/admin/users/[id]/unsuspend/route';
import { POST as batchDelete } from '@/app/api/admin/users/batch/delete/route';
import { POST as setRole } from '@/app/api/admin/users/[id]/role/route';

const NOW = new Date('2026-12-08T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const target = (over: Record<string, unknown> = {}) => ({
  id: 'u2',
  email: 'sam@example.com',
  name: 'Sam',
  role: 'USER',
  deletedAt: null,
  suspendedAt: null,
  ...over,
});

const post = (url: string, body: unknown, method = 'POST') =>
  new NextRequest(`http://localhost${url}`, {
    method,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

beforeEach(() => {
  jest.clearAllMocks();
  (hasSystemAdminPermission as jest.Mock).mockResolvedValue(true);
  db.systemAdmin.findMany.mockResolvedValue([]);
  db.user.count.mockResolvedValue(0);
  db.user.updateMany.mockResolvedValue({ count: 1 });
});

describe('user list filters', () => {
  const and = (filters: Parameters<typeof buildUserWhere>[0]) => (buildUserWhere(filters, NOW).AND as any[]);

  it('hides deleted users by default', () => {
    expect(and({})).toEqual([{ deletedAt: null }]);
  });

  it('maps each status to the real columns', () => {
    expect(and({ status: 'active' })).toEqual([{ deletedAt: null, suspendedAt: null }]);
    expect(and({ status: 'suspended' })).toEqual([{ deletedAt: null, suspendedAt: { not: null } }]);
    expect(and({ status: 'deleted' })).toEqual([{ deletedAt: { not: null } }]);
  });

  it('filters role and searches email or name', () => {
    expect(and({ role: 'ADMIN', search: ' pat ' })).toEqual([
      { role: 'ADMIN' },
      { deletedAt: null },
      { OR: [{ email: { contains: 'pat', mode: 'insensitive' } }, { name: { contains: 'pat', mode: 'insensitive' } }] },
    ]);
  });

  it('applies created and last-login date ranges, inclusive of the end day', () => {
    const where = and({ createdFrom: '2026-11-01', createdTo: '2026-11-30', lastLoginFrom: '2026-12-01' });
    expect(where).toContainEqual({
      createdAt: { gte: new Date('2026-11-01'), lte: new Date(new Date('2026-11-30').getTime() + DAY - 1) },
    });
    expect(where).toContainEqual({ lastLoginAt: { gte: new Date('2026-12-01') } });
  });

  it('applies activity windows; dormant includes users who never signed in', () => {
    expect(and({ activity: 'active_week' })).toContainEqual({ lastLoginAt: { gte: new Date(NOW.getTime() - 7 * DAY) } });
    expect(and({ activity: 'active_month' })).toContainEqual({ lastLoginAt: { gte: new Date(NOW.getTime() - 30 * DAY) } });
    expect(and({ activity: 'dormant' })).toContainEqual({
      OR: [{ lastLoginAt: null }, { lastLoginAt: { lt: new Date(NOW.getTime() - 90 * DAY) } }],
    });
  });

  it('rejects unknown values instead of ignoring them', () => {
    expect(() => buildUserWhere({ status: 'banned' })).toThrow(UserFilterError);
    expect(() => buildUserWhere({ role: 'ROOT' })).toThrow(UserFilterError);
    expect(() => buildUserWhere({ activity: 'sometimes' })).toThrow(UserFilterError);
  });
});

describe('GET /api/admin/users', () => {
  it('pages in the database and maps status and last login from real columns', async () => {
    db.user.count.mockResolvedValue(45);
    db.user.findMany.mockResolvedValue([
      { id: 'a', email: 'a@x.com', name: 'A', role: 'USER', createdAt: NOW, lastLoginAt: NOW, deletedAt: null, suspendedAt: null, _count: { organizations: 1, websites: 2 } },
      { id: 'b', email: 'b@x.com', name: null, role: 'ADMIN', createdAt: NOW, lastLoginAt: null, deletedAt: null, suspendedAt: NOW, _count: { organizations: 0, websites: 0 } },
      { id: 'c', email: 'c@x.com', name: null, role: 'USER', createdAt: NOW, lastLoginAt: null, deletedAt: NOW, suspendedAt: NOW, _count: { organizations: 0, websites: 0 } },
    ]);
    const res = await listUsers(new NextRequest('http://localhost/api/admin/users?page=3&pageSize=20&status=deleted&activity=dormant'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pagination).toEqual({ page: 3, pageSize: 20, total: 45 });
    expect(body.data.map((u: any) => [u.status, u.lastLogin])).toEqual([
      ['active', NOW.toISOString()],
      ['suspended', null],
      ['deleted', null],
    ]);
    const args = db.user.findMany.mock.calls[0][0];
    expect(args.skip).toBe(40);
    expect(args.take).toBe(20);
    expect(args.where.AND).toContainEqual({ deletedAt: { not: null } });
    expect(db.user.count.mock.calls[0][0].where).toEqual(args.where);
  });

  it('answers 400 for an unknown filter value', async () => {
    const res = await listUsers(new NextRequest('http://localhost/api/admin/users?status=banned'));
    expect(res.status).toBe(400);
  });
});

describe('suspend, unsuspend and delete rules', () => {
  it('suspends for real: sets suspendedAt and suspendedBy, and ends every session for good', async () => {
    db.user.findUnique.mockResolvedValue(target());
    const result = await changeUserLifecycle('suspend', 'u2', 'admin1', NOW);
    expect(result.ok).toBe(true);
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u2', deletedAt: null, suspendedAt: null },
      // sessionsRevokedAt: a web sign-in from before stays signed out once reinstated (lib/session-auth).
      data: { suspendedAt: NOW, suspendedBy: 'admin1', sessionsRevokedAt: NOW },
    });
    // Their phones are signed out for good, so lifting the suspension doesn't bring them back.
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u2', revokedAt: null },
      data: { revokedAt: NOW, revokedByUserId: 'admin1', pushToken: null },
    });
  });

  it('unsuspends for real: clears both columns, and ends what a sign-in racing the suspension got', async () => {
    db.user.findUnique.mockResolvedValue(target({ suspendedAt: NOW }));
    const result = await changeUserLifecycle('unsuspend', 'u2', 'admin1', NOW);
    expect(result.ok).toBe(true);
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u2', deletedAt: null, suspendedAt: { not: null } },
      data: { suspendedAt: null, suspendedBy: null, sessionsRevokedAt: NOW },
    });
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u2', revokedAt: null },
      data: { revokedAt: NOW, revokedByUserId: 'admin1', pushToken: null },
    });
  });

  it('deletes softly: sets deletedAt', async () => {
    db.user.findUnique.mockResolvedValue(target());
    const result = await changeUserLifecycle('delete', 'u2', 'admin1', NOW);
    expect(result.ok).toBe(true);
    expect(db.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u2', deletedAt: null }, data: { deletedAt: NOW } });
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u2', revokedAt: null } }));
  });

  it.each(['suspend', 'unsuspend', 'delete'] as const)('refuses to %s your own account', async (action) => {
    const result = await changeUserLifecycle(action, 'admin1', 'admin1', NOW);
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it.each(['suspend', 'delete'] as const)('refuses to %s the last active Global_Admin', async (action) => {
    db.user.findUnique.mockResolvedValue(target({ role: 'GLOBAL_ADMIN' }));
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'u2' }]);
    db.user.count.mockResolvedValue(0);
    const result = await changeUserLifecycle(action, 'u2', 'admin1', NOW);
    expect(result).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('last active global admin') });
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it('counts holders of the Global_Admin RBAC role as global admins', async () => {
    db.user.findUnique.mockResolvedValue(target({ role: 'ADMIN' }));
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'u2' }]);
    db.user.count.mockResolvedValue(0);
    expect(await changeUserLifecycle('suspend', 'u2', 'admin1', NOW)).toMatchObject({ ok: false, status: 409 });
  });

  it('allows it when another active global admin remains', async () => {
    db.user.findUnique.mockResolvedValue(target({ role: 'GLOBAL_ADMIN' }));
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'u2' }, { userId: 'g2' }]);
    db.user.count.mockResolvedValue(1);
    expect(await changeUserLifecycle('suspend', 'u2', 'admin1', NOW)).toMatchObject({ ok: true });
    expect(db.user.count.mock.calls[0][0].where).toEqual({ id: { in: ['g2'] }, deletedAt: null, suspendedAt: null });
  });

  it('does not count the GLOBAL_ADMIN account type alone: limited admins cannot stand in for the last Global_Admin', async () => {
    // Every portal account has the GLOBAL_ADMIN account type, whatever its RBAC role.
    db.user.findUnique.mockResolvedValue(target({ role: 'GLOBAL_ADMIN' }));
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'u2' }]);
    db.user.count.mockResolvedValue(5); // other GLOBAL_ADMIN-type accounts exist, none holds Global_Admin
    expect(await changeUserLifecycle('delete', 'u2', 'admin1', NOW)).toMatchObject({ ok: false, status: 409 });
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it('lets a limited admin (account type only, no Global_Admin role) be suspended', async () => {
    db.user.findUnique.mockResolvedValue(target({ role: 'GLOBAL_ADMIN' }));
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'admin1' }]);
    expect(await changeUserLifecycle('suspend', 'u2', 'admin1', NOW)).toMatchObject({ ok: true });
  });

  it('refuses state changes that make no sense', async () => {
    db.user.findUnique.mockResolvedValue(target({ suspendedAt: NOW }));
    expect(await changeUserLifecycle('suspend', 'u2', 'admin1')).toMatchObject({ ok: false, status: 409 });
    db.user.findUnique.mockResolvedValue(target());
    expect(await changeUserLifecycle('unsuspend', 'u2', 'admin1')).toMatchObject({ ok: false, status: 409 });
    db.user.findUnique.mockResolvedValue(target({ deletedAt: NOW }));
    expect(await changeUserLifecycle('delete', 'u2', 'admin1')).toMatchObject({ ok: false, status: 409 });
    db.user.findUnique.mockResolvedValue(null);
    expect(await changeUserLifecycle('delete', 'u2', 'admin1')).toMatchObject({ ok: false, status: 404 });
  });

  it('reports a lost race instead of claiming success', async () => {
    db.user.findUnique.mockResolvedValue(target());
    db.user.updateMany.mockResolvedValue({ count: 0 });
    expect(await changeUserLifecycle('suspend', 'u2', 'admin1')).toMatchObject({ ok: false, status: 409 });
  });
});

describe('lifecycle routes', () => {
  const ctx = { params: { id: 'u2' } };

  it('suspend requires a justification, writes, and audits SUSPEND_USER', async () => {
    db.user.findUnique.mockResolvedValue(target());
    expect((await suspend(post('/api/admin/users/u2/suspend', {}), ctx)).status).toBe(400);
    expect(db.user.updateMany).not.toHaveBeenCalled();

    const res = await suspend(post('/api/admin/users/u2/suspend', { justification: 'abuse report #12' }), ctx);
    expect(res.status).toBe(200);
    expect(db.user.updateMany).toHaveBeenCalledTimes(1);
    expect(logSystemAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SUSPEND_USER', resourceId: 'u2', justification: 'abuse report #12', status: 'success' })
    );
  });

  it('suspend without the claim is refused and audited as denied', async () => {
    (hasSystemAdminPermission as jest.Mock).mockResolvedValue(false);
    const res = await suspend(post('/api/admin/users/u2/suspend', { justification: 'x' }), ctx);
    expect(res.status).toBe(403);
    expect(hasSystemAdminPermission).toHaveBeenCalledWith('admin1', 'system_admin_portal:users:suspend');
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'SUSPEND_USER_DENIED' }));
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it('a refused suspend is not reported as success', async () => {
    db.user.findUnique.mockResolvedValue(target({ role: 'GLOBAL_ADMIN' }));
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'u2' }]);
    const res = await suspend(post('/api/admin/users/u2/suspend', { justification: 'rotation' }), ctx);
    expect(res.status).toBe(409);
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'SUSPEND_USER_FAILED', status: 'failure' }));
    expect(logSystemAdminAction).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'SUSPEND_USER' }));
  });

  it('unsuspend checks its own claim and clears the suspension', async () => {
    db.user.findUnique.mockResolvedValue(target({ suspendedAt: NOW }));
    const res = await unsuspend(post('/api/admin/users/u2/unsuspend', { justification: 'appeal granted' }), ctx);
    expect(res.status).toBe(200);
    expect(hasSystemAdminPermission).toHaveBeenCalledWith('admin1', 'system_admin_portal:users:unsuspend');
    expect(db.user.updateMany.mock.calls[0][0].data).toEqual({ suspendedAt: null, suspendedBy: null, sessionsRevokedAt: expect.any(Date) });
  });

  it('DELETE soft-deletes and audits USER_DELETED', async () => {
    db.user.findUnique.mockResolvedValue(target());
    const res = await deleteUser(post('/api/admin/users/u2', { justification: 'requested by user' }, 'DELETE'), ctx);
    expect(res.status).toBe(200);
    expect(db.user.updateMany.mock.calls[0][0].data).toEqual({ deletedAt: expect.any(Date) });
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'USER_DELETED', status: 'success' }));
  });

  it('batch delete applies the shared rules per user and reports each failure', async () => {
    db.user.findUnique.mockImplementation(async ({ where }: any) =>
      where.id === 'u2' ? target() : where.id === 'g1' ? target({ id: 'g1', role: 'GLOBAL_ADMIN' }) : null
    );
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'g1' }]);
    const res = await batchDelete(post('/api/admin/users/batch/delete', { userIds: ['u2', 'g1', 'nobody'], justification: 'cleanup' }));
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.deleted).toEqual(['u2']);
    expect(body.failed).toEqual([
      { userId: 'g1', reason: 'Cannot delete the last active global admin' },
      { userId: 'nobody', reason: 'User not found' },
    ]);
    expect(db.user.updateMany).toHaveBeenCalledTimes(1);
  });

  it('batch delete refuses to include yourself', async () => {
    const res = await batchDelete(post('/api/admin/users/batch/delete', { userIds: ['admin1'], justification: 'cleanup' }));
    expect(res.status).toBe(400);
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });
});

describe('role assignment', () => {
  const ctx = { params: { id: 'u2' } };

  beforeEach(() => {
    db.user.findUnique.mockResolvedValue(target({ role: 'GLOBAL_ADMIN' }));
    db.systemAdminRole.findUnique.mockResolvedValue({ id: 'r-support', name: 'Support' });
    db.systemAdmin.findUnique.mockResolvedValue({ id: 'sa2' });
    db.systemAdminRoleAssignment.count.mockResolvedValue(1);
    db.systemAdminRoleAssignment.findMany.mockResolvedValue([
      { id: 'as-old', roleId: 'r-old', role: { id: 'r-old', name: 'Auditor' } },
    ]);
    db.systemAdminRoleAssignment.create.mockResolvedValue({ id: 'as-new' });
  });

  it('replaces the held role with the chosen one, by SystemAdmin id, and audits both', async () => {
    const res = await setRole(post('/api/admin/users/u2/role', { roleId: 'r-support', justification: 'moving to support' }), ctx);
    expect(res.status).toBe(200);
    expect(db.systemAdminRoleAssignment.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['as-old'] } } });
    expect(db.systemAdminRoleAssignment.create).toHaveBeenCalledWith({
      data: { adminId: 'sa2', roleId: 'r-support', assignedBy: 'admin1' },
      select: { id: true },
    });
    expect(hasSystemAdminPermission).toHaveBeenCalledWith('admin1', 'system_admin_portal:rbac:revoke_role');
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'ROLE_REVOKED', resourceId: 'as-old' }));
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'ROLE_ASSIGNED', resourceId: 'as-new' }));
  });

  it('creates the SystemAdmin record when the user has none', async () => {
    db.systemAdmin.findUnique.mockResolvedValue(null);
    db.systemAdmin.create.mockResolvedValue({ id: 'sa-new' });
    db.systemAdminRoleAssignment.count.mockResolvedValue(0);
    db.systemAdminRoleAssignment.findMany.mockResolvedValue([]);
    const res = await setRole(post('/api/admin/users/u2/role', { roleId: 'r-support', justification: 'new support hire' }), ctx);
    expect(res.status).toBe(200);
    expect(db.systemAdmin.create).toHaveBeenCalled();
    expect(db.systemAdminRoleAssignment.create.mock.calls[0][0].data.adminId).toBe('sa-new');
  });

  it('refuses your own account and plain user accounts', async () => {
    expect((await setRole(post('/api/admin/users/admin1/role', { roleId: 'r', justification: 'j' }), { params: { id: 'admin1' } })).status).toBe(403);
    db.user.findUnique.mockResolvedValue(target({ role: 'USER' }));
    expect((await setRole(post('/api/admin/users/u2/role', { roleId: 'r-support', justification: 'j' }), ctx)).status).toBe(400);
    expect(db.systemAdminRoleAssignment.create).not.toHaveBeenCalled();
  });

  it('will not take Global_Admin from the last active global admin', async () => {
    db.systemAdminRoleAssignment.findMany.mockResolvedValue([
      { id: 'as-g', roleId: 'r-global', role: { id: 'r-global', name: 'Global_Admin' } },
    ]);
    db.systemAdmin.findMany.mockResolvedValue([]);
    const res = await setRole(post('/api/admin/users/u2/role', { roleId: 'r-support', justification: 'demote' }), ctx);
    expect(res.status).toBe(409);
    expect(db.systemAdminRoleAssignment.deleteMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/users/[id]', () => {
  it('returns real status, last login, organizations, admin role and a recorded activity feed', async () => {
    const created = new Date('2026-01-01T00:00:00Z');
    db.user.findUnique.mockImplementation(async ({ where }: any) =>
      where.id === 'u2'
        ? {
            id: 'u2',
            email: 'sam@example.com',
            name: 'Sam',
            role: 'ADMIN',
            createdAt: created,
            lastLoginAt: new Date('2026-12-07T09:00:00Z'),
            passwordChangedAt: new Date('2026-02-01T00:00:00Z'),
            suspendedAt: new Date('2026-12-07T10:00:00Z'),
            suspendedBy: 'admin1',
            deletedAt: null,
            _count: { organizations: 1, websites: 1, passkeyCredentials: 2 },
            organizations: [{ role: 'OWNER', organization: { id: 'o1', name: 'Org One' } }],
          }
        : { id: 'admin1', name: 'Ada', email: 'ada@example.com' }
    );
    db.systemAdmin.findUnique.mockResolvedValue({ id: 'sa2', isActive: true, roleAssignments: [{ role: { id: 'r1', name: 'Support' } }] });
    db.website.findMany.mockResolvedValue([
      { id: 'w1', name: 'Site', createdAt: new Date('2026-03-01T00:00:00Z'), publishedAt: new Date('2026-03-02T00:00:00Z') },
    ]);
    db.organizationInvite.findMany.mockResolvedValue([]);
    db.systemAdminAuditLog.findMany.mockResolvedValue([
      { id: 'l1', action: 'SUSPEND_USER', status: 'success', justification: 'abuse', performedAt: new Date('2026-12-07T10:00:00Z'), performedBy: 'admin1' },
    ]);
    db.user.findMany.mockResolvedValue([{ id: 'admin1', name: 'Ada', email: 'ada@example.com' }]);

    const res = await getUser(new NextRequest('http://localhost/api/admin/users/u2'), { params: { id: 'u2' } });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      status: 'suspended',
      lastLogin: '2026-12-07T09:00:00.000Z',
      suspendedBy: { id: 'admin1', name: 'Ada' },
      passkeyCount: 2,
      organizations: [{ id: 'o1', name: 'Org One', memberRole: 'OWNER' }],
      systemAdmin: { id: 'sa2', roles: [{ id: 'r1', name: 'Support' }] },
    });
    expect(data.activity.map((a: any) => a.type)).toEqual([
      'admin_action',
      'login',
      'website_published',
      'website_created',
      'password_changed',
      'account_created',
    ]);
    expect(data.activity[0]).toMatchObject({ title: 'Suspend user', description: 'by Ada — abuse' });
    expect(db.systemAdminAuditLog.findMany.mock.calls[0][0].where).toEqual({ resourceId: 'u2' });
  });

  it('404s for an unknown user', async () => {
    db.user.findUnique.mockResolvedValue(null);
    const res = await getUser(new NextRequest('http://localhost/api/admin/users/x'), { params: { id: 'x' } });
    expect(res.status).toBe(404);
  });
});
