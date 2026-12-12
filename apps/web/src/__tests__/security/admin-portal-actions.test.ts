/**
 * @jest-environment node
 *
 * Admin portal actions that used to only pretend: passkey revoke and the
 * passkey requirement now write, the website "delete" archives, and the logs
 * page reads real tables behind the logs claim. Email stats count what their
 * labels say.
 */
import { NextRequest, NextResponse } from 'next/server';

const db = {
  user: { findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn() },
  passkeyCredential: { findFirst: jest.fn(), count: jest.fn(), update: jest.fn() },
  website: { findUnique: jest.fn(), updateMany: jest.fn() },
  systemAdminAuditLog: { findMany: jest.fn(), count: jest.fn(), create: jest.fn() },
  serverLog: { findMany: jest.fn(), count: jest.fn() },
  emailTemplate: { count: jest.fn(), findMany: jest.fn() },
  emailSendLog: { count: jest.fn() },
  systemAdmin: { count: jest.fn(async () => 0) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
// The archive checks its organization afterwards (MOB-33): active here, so the cascade isn't run.
jest.mock('@/lib/org-cascade', () => ({
  effectiveStatuses: async (ids: string[]) => new Map(ids.map((id) => [id, 'ACTIVE'])),
  applyOrgStatus: async () => ({ suspended: 0, restored: 0, purgeFailed: 0 }),
}));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: jest.fn() }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn(), requireAdminForSlug: jest.fn() }));
jest.mock('@/app/api/admin/[...slug]/route', () => ({ GET: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn() }));

import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { requireAdmin } from '@/lib/require-admin';
import { revalidateSite } from '@campaignsites/provisioning-core';
import { PATCH as patchRequirement } from '@/app/api/admin/passkeys/[userId]/route';
import { DELETE as revokeRoute } from '@/app/api/admin/passkeys/[userId]/[credId]/route';
import * as listRoute from '@/app/api/admin/passkeys/route';
import { DELETE as archiveRoute } from '@/app/api/admin/websites/[id]/route';
import { GET as auditLogs } from '@/app/api/admin/logs/audit/route';
import { GET as serverLogs } from '@/app/api/admin/logs/server/route';
import { GET as emailStats } from '@/app/api/admin/email/stats/route';
import { GET as emailTemplates } from '@/app/api/admin/email/templates/route';

const session = parseAndVerifySessionToken as jest.Mock;
const can = hasSystemAdminPermission as jest.Mock;
const audit = logSystemAdminAction as jest.Mock;
const adminAuth = requireAdmin as jest.Mock;
const purge = revalidateSite as jest.Mock;

function req(url: string, method = 'GET', body?: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: { cookie: 'campaignsites_session=tok', 'content-type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  session.mockResolvedValue({ userId: 'actor' });
  can.mockResolvedValue(true);
  adminAuth.mockResolvedValue({ ok: true, userId: 'actor' });
});

describe('passkeys', () => {
  const target = { id: 'u2', role: 'ADMIN', email: 'a@x.test', name: 'Ann', requirePasskey: false, deletedAt: null };

  it('the list route no longer exports the unreachable PATCH and DELETE', () => {
    const methods = Object.keys(listRoute).filter((k) => /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(k));
    expect(methods).toEqual(['GET']);
  });

  it('sets User.requirePasskey and audits it with the justification', async () => {
    db.user.findUnique.mockResolvedValue(target);
    db.user.update.mockResolvedValue({ id: 'u2', requirePasskey: true });

    const res = await patchRequirement(req('/api/admin/passkeys/u2', 'PATCH', { requirePasskey: true, justification: ' Lost laptop ' }), { params: { userId: 'u2' } });

    expect(res.status).toBe(200);
    expect(can).toHaveBeenCalledWith('actor', 'system_admin_portal:security:write');
    expect(db.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u2' }, data: { requirePasskey: true } }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      action: 'PASSKEY_REQUIREMENT_CHANGED', resourceId: 'u2', performedBy: 'actor', justification: 'Lost laptop', status: 'success',
    }));
  });

  it('refuses without a justification or a boolean, and writes nothing', async () => {
    const noReason = await patchRequirement(req('/api/admin/passkeys/u2', 'PATCH', { requirePasskey: true }), { params: { userId: 'u2' } });
    const noBool = await patchRequirement(req('/api/admin/passkeys/u2', 'PATCH', { requirePasskey: 'yes', justification: 'x' }), { params: { userId: 'u2' } });
    expect([noReason.status, noBool.status]).toEqual([400, 400]);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('refuses without security:write', async () => {
    can.mockResolvedValue(false);
    const res = await patchRequirement(req('/api/admin/passkeys/u2', 'PATCH', { requirePasskey: true, justification: 'x' }), { params: { userId: 'u2' } });
    expect(res.status).toBe(403);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("refuses to change another Global Admin's requirement, and audits the denial", async () => {
    db.user.findUnique.mockResolvedValue(target);
    db.systemAdmin.count.mockResolvedValueOnce(1);
    const res = await patchRequirement(req('/api/admin/passkeys/u2', 'PATCH', { requirePasskey: false, justification: 'x' }), { params: { userId: 'u2' } });
    expect(res.status).toBe(403);
    expect(db.user.update).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'PASSKEY_REQUIREMENT_DENIED', status: 'failure' }));
  });

  const cred = (over: Record<string, unknown> = {}) => ({
    id: 'c1', revokedAt: null, deviceName: 'YubiKey', user: { email: 'a@x.test', name: 'Ann', requirePasskey: true }, ...over,
  });

  it('revokes by setting revokedAt and revokedByUserId, and audits it', async () => {
    db.passkeyCredential.findFirst.mockResolvedValue(cred());
    db.passkeyCredential.update.mockResolvedValue({ id: 'c1', revokedAt: new Date() });

    const res = await revokeRoute(req('/api/admin/passkeys/u2/c1', 'DELETE', { justification: 'Stolen' }), { params: { userId: 'u2', credId: 'c1' } });

    expect(res.status).toBe(200);
    expect(db.passkeyCredential.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'c1', userId: 'u2' } }));
    expect(db.passkeyCredential.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'c1' }, data: { revokedAt: expect.any(Date), revokedByUserId: 'actor' },
    }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'PASSKEY_REVOKED', resourceId: 'c1', justification: 'Stolen' }));
  });

  it("may revoke another admin's last passkey (that is how a lost device is cut off)", async () => {
    db.passkeyCredential.findFirst.mockResolvedValue(cred());
    db.passkeyCredential.update.mockResolvedValue({ id: 'c1' });
    const res = await revokeRoute(req('/api/admin/passkeys/u2/c1', 'DELETE', { justification: 'x' }), { params: { userId: 'u2', credId: 'c1' } });
    expect(res.status).toBe(200);
    expect(db.passkeyCredential.count).not.toHaveBeenCalled();
  });

  it('won’t revoke another Global Admin’s passkey (that would undo their passkey requirement), and audits the attempt', async () => {
    db.passkeyCredential.findFirst.mockResolvedValue(cred());
    db.systemAdmin.count.mockResolvedValueOnce(1);
    const res = await revokeRoute(req('/api/admin/passkeys/u2/c1', 'DELETE', { justification: 'x' }), { params: { userId: 'u2', credId: 'c1' } });
    expect(res.status).toBe(403);
    expect(db.passkeyCredential.update).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'PASSKEY_REVOKE_DENIED', status: 'failure' }));
  });

  it('will not let an admin revoke their own last passkey while their account requires one', async () => {
    db.passkeyCredential.findFirst.mockResolvedValue(cred());
    db.passkeyCredential.count.mockResolvedValue(1);
    const res = await revokeRoute(req('/api/admin/passkeys/actor/c1', 'DELETE', { justification: 'x' }), { params: { userId: 'actor', credId: 'c1' } });
    expect(res.status).toBe(400);
    expect(db.passkeyCredential.count).toHaveBeenCalledWith({ where: { userId: 'actor', revokedAt: null } });
    expect(db.passkeyCredential.update).not.toHaveBeenCalled();
  });

  it('lets an admin revoke one of their own when another stays active, or when none is required', async () => {
    db.passkeyCredential.update.mockResolvedValue({ id: 'c1' });
    db.passkeyCredential.findFirst.mockResolvedValueOnce(cred());
    db.passkeyCredential.count.mockResolvedValueOnce(2);
    const spare = await revokeRoute(req('/api/admin/passkeys/actor/c1', 'DELETE', { justification: 'x' }), { params: { userId: 'actor', credId: 'c1' } });
    db.passkeyCredential.findFirst.mockResolvedValueOnce(cred({ user: { email: 'a', name: null, requirePasskey: false } }));
    const notRequired = await revokeRoute(req('/api/admin/passkeys/actor/c1', 'DELETE', { justification: 'x' }), { params: { userId: 'actor', credId: 'c1' } });
    expect([spare.status, notRequired.status]).toEqual([200, 200]);
    expect(db.passkeyCredential.update).toHaveBeenCalledTimes(2);
  });

  it('answers 404 for a passkey of another user, 409 for one already revoked, 400 without a reason', async () => {
    db.passkeyCredential.findFirst.mockResolvedValueOnce(null);
    const missing = await revokeRoute(req('/api/admin/passkeys/u2/cX', 'DELETE', { justification: 'x' }), { params: { userId: 'u2', credId: 'cX' } });
    db.passkeyCredential.findFirst.mockResolvedValueOnce(cred({ revokedAt: new Date() }));
    const again = await revokeRoute(req('/api/admin/passkeys/u2/c1', 'DELETE', { justification: 'x' }), { params: { userId: 'u2', credId: 'c1' } });
    const noBody = await revokeRoute(req('/api/admin/passkeys/u2/c1', 'DELETE'), { params: { userId: 'u2', credId: 'c1' } });
    expect([missing.status, again.status, noBody.status]).toEqual([404, 409, 400]);
    expect(db.passkeyCredential.update).not.toHaveBeenCalled();
  });
});

describe('website archive (the delete route)', () => {
  const site = { id: 'w1', name: 'Jordan for Senate', slug: 'jordan', mode: 'NORMAL', activeRunId: null, organizationId: 'o1', domains: [{ hostname: 'jordan.test' }] };

  it('archives instead of deleting: mode ARCHIVED, archivedAt, audited, renderer purged', async () => {
    db.website.findUnique.mockResolvedValue(site);
    db.website.updateMany.mockResolvedValue({ count: 1 });
    purge.mockResolvedValue(true);

    const res = await archiveRoute(req('/api/admin/websites/w1', 'DELETE', { justification: 'Campaign over' }), { params: { id: 'w1' } });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ archived: true, rendererPurged: true });
    expect(can).toHaveBeenCalledWith('actor', 'system_admin_portal:websites:delete');
    expect(db.website.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', mode: 'NORMAL', activeRunId: null },
      data: { mode: 'ARCHIVED', archivedAt: expect.any(Date), modeChangedAt: expect.any(Date) },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_ARCHIVED', justification: 'Campaign over', status: 'success' }));
    expect(purge).toHaveBeenCalledWith({ slug: 'jordan', hostnames: ['jordan.test'] }, { immediate: true });
  });

  it('sends the justification the old hook dropped: none means 400 and no write', async () => {
    const res = await archiveRoute(req('/api/admin/websites/w1', 'DELETE'), { params: { id: 'w1' } });
    expect(res.status).toBe(400);
    expect(db.website.updateMany).not.toHaveBeenCalled();
  });

  it('refuses archived and suspended sites, and a mode that changed underneath', async () => {
    db.website.findUnique.mockResolvedValueOnce({ ...site, mode: 'ARCHIVED' });
    const archived = await archiveRoute(req('/api/admin/websites/w1', 'DELETE', { justification: 'x' }), { params: { id: 'w1' } });
    db.website.findUnique.mockResolvedValueOnce({ ...site, mode: 'SUSPENDED' });
    const suspended = await archiveRoute(req('/api/admin/websites/w1', 'DELETE', { justification: 'x' }), { params: { id: 'w1' } });
    db.website.findUnique.mockResolvedValueOnce({ ...site, activeRunId: 'run_1' });
    const building = await archiveRoute(req('/api/admin/websites/w1', 'DELETE', { justification: 'x' }), { params: { id: 'w1' } });
    db.website.findUnique.mockResolvedValueOnce(site);
    db.website.updateMany.mockResolvedValueOnce({ count: 0 });
    const raced = await archiveRoute(req('/api/admin/websites/w1', 'DELETE', { justification: 'x' }), { params: { id: 'w1' } });
    expect([archived.status, suspended.status, building.status, raced.status]).toEqual([409, 409, 409, 409]);
    expect(purge).not.toHaveBeenCalled();
  });

  it('records a failure in the audit trail too, not only in the server log', async () => {
    db.website.findUnique.mockResolvedValue(site);
    db.website.updateMany.mockRejectedValueOnce(new Error('connection reset'));
    audit.mockResolvedValue(undefined);
    const res = await archiveRoute(req('/api/admin/websites/w1', 'DELETE', { justification: 'x' }), { params: { id: 'w1' } });
    expect(res.status).toBe(500);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'WEBSITE_ARCHIVE_ERROR', resourceId: 'w1', performedBy: 'actor', status: 'failure', errorMessage: 'connection reset' }),
    );
  });

  it('refuses without websites:delete and audits the denial', async () => {
    can.mockResolvedValue(false);
    const res = await archiveRoute(req('/api/admin/websites/w1', 'DELETE', { justification: 'x' }), { params: { id: 'w1' } });
    expect(res.status).toBe(403);
    expect(db.website.findUnique).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_ARCHIVE_DENIED' }));
  });
});

describe('logs API', () => {
  it('needs system_admin_portal:logs:read for both logs', async () => {
    adminAuth.mockResolvedValue({ ok: false, error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    const a = await auditLogs(req('/api/admin/logs/audit'));
    const s = await serverLogs(req('/api/admin/logs/server'));
    expect([a.status, s.status]).toEqual([403, 403]);
    expect(adminAuth).toHaveBeenCalledWith('system_admin_portal:logs:read');
    expect(db.systemAdminAuditLog.findMany).not.toHaveBeenCalled();
    expect(db.serverLog.findMany).not.toHaveBeenCalled();
  });

  it('pages the audit trail, applies filters and names who acted', async () => {
    db.systemAdminAuditLog.findMany.mockResolvedValue([
      { id: 'l1', performedAt: new Date('2026-12-07T10:00:00Z'), action: 'PASSKEY_REVOKED', resourceType: 'PasskeyCredential', resourceId: 'c1', resourceName: null, changes: null, justification: 'x', status: 'success', errorMessage: null, performedBy: 'actor', createdAt: new Date() },
    ]);
    db.systemAdminAuditLog.count.mockResolvedValue(120);
    db.user.findMany.mockResolvedValue([{ id: 'actor', email: 'me@x.test', name: 'Me' }]);

    const res = await auditLogs(req('/api/admin/logs/audit?page=3&pageSize=50&status=failure&action=PASSKEY_REVOKED&from=2026-12-01&to=2026-12-07&q=lost'));
    const body = await res.json();

    expect(res.status).toBe(200);
    const args = db.systemAdminAuditLog.findMany.mock.calls[0][0];
    expect(args.skip).toBe(100);
    expect(args.take).toBe(50);
    expect(args.where).toMatchObject({
      action: 'PASSKEY_REVOKED',
      status: 'failure',
      performedAt: { gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2026-12-08T00:00:00Z') },
    });
    expect(args.where.OR).toEqual(expect.arrayContaining([{ justification: { contains: 'lost', mode: 'insensitive' } }]));
    expect(body.pagination).toEqual({ page: 3, pageSize: 50, total: 120, totalPages: 3 });
    expect(body.data[0].performer).toEqual({ id: 'actor', email: 'me@x.test', name: 'Me' });
  });

  it('caps the page size and ignores bad paging, levels and dates', async () => {
    db.serverLog.findMany.mockResolvedValue([]);
    db.serverLog.count.mockResolvedValue(0);
    const res = await serverLogs(req('/api/admin/logs/server?page=-2&pageSize=5000&level=TRACE&from=yesterday'));
    const body = await res.json();
    const args = db.serverLog.findMany.mock.calls[0][0];
    expect(args.skip).toBe(0);
    expect(args.take).toBe(100);
    expect(args.where).toEqual({});
    expect(body.pagination).toEqual({ page: 1, pageSize: 100, total: 0, totalPages: 1 });
  });

  it('filters the server log by level and source', async () => {
    db.serverLog.findMany.mockResolvedValue([]);
    db.serverLog.count.mockResolvedValue(0);
    await serverLogs(req('/api/admin/logs/server?level=error&source=org-cascade'));
    expect(db.serverLog.findMany.mock.calls[0][0].where).toEqual({ level: 'ERROR', source: { startsWith: 'org-cascade' } });
  });
});

describe('email', () => {
  it('stats count sent and failed sends, not "tests", and only non-archived templates', async () => {
    db.emailTemplate.count.mockResolvedValueOnce(9).mockResolvedValueOnce(7);
    db.emailSendLog.count.mockResolvedValueOnce(40).mockResolvedValueOnce(2);
    const res = await emailStats(req('/api/admin/email/stats'));
    expect(await res.json()).toEqual({ totalTemplates: 9, activeTemplates: 7, sentLast7Days: 40, failedLast7Days: 2 });
    expect(db.emailSendLog.count.mock.calls.map((c) => c[0].where.status)).toEqual(['sent', 'failed']);
  });

  it('lists inactive templates too, so they can be turned back on', async () => {
    db.emailTemplate.findMany.mockResolvedValue([]);
    await emailTemplates(req('/api/admin/email/templates'));
    expect(db.emailTemplate.findMany.mock.calls[0][0].where).toEqual({ isArchived: false });
  });
});
