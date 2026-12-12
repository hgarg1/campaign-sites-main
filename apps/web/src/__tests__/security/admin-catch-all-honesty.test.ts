/**
 * @jest-environment node
 *
 * The admin catch-all answered 200 `{ success: true }` to any POST or PATCH it
 * did not implement, and 204 to any such DELETE, so the portal reported
 * success for things that never happened. It served invented data too: alert
 * rules, an ops@example.com channel, API keys, rate limits, billing and
 * reports. Now an unknown mutation is a 404 with an error, the inventions are
 * gone, and what remains reads real rows, such as an organization's members.
 * (The security rules have their own route: security-settings-route.test.ts.)
 */
import { NextRequest } from 'next/server';

const db = {
  organization: { findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
  website: { findUnique: jest.fn() },
  organizationMember: { findMany: jest.fn(), findUnique: jest.fn(), count: jest.fn(), update: jest.fn(), delete: jest.fn() },
  $transaction: jest.fn(),
};
const audit = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/require-admin', () => ({ requireAdminForSlug: jest.fn(async () => ({ ok: true, userId: 'admin1' })) }));
jest.mock('@/lib/site-monitor', () => ({ monitoringAlerts: jest.fn(), monitoringHealth: jest.fn() }));
const mockOrgById = jest.fn();
const mockSiteById = jest.fn();
jest.mock('@/lib/admin-live', () => ({
  getAdminSnapshot: jest.fn(async () => ({ organizations: [], websites: [] })),
  getPaginatedWebsites: jest.fn(),
  getPaginatedOrganizations: jest.fn(),
  getAdminOrganizationById: (...a: unknown[]) => mockOrgById(...a),
  getAdminWebsiteById: (...a: unknown[]) => mockSiteById(...a),
}));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => audit(...a) }));
jest.mock('@/lib/notifications', () => ({ notifyAdmins: jest.fn(async () => {}), notifyOrgMembers: jest.fn(async () => {}) }));
jest.mock('@/lib/domain-events', () => ({ emitDomainEvent: jest.fn(async () => {}) }));

import { DELETE, GET, PATCH, POST } from '@/app/api/admin/[...slug]/route';

const url = (slug: string[]) => `https://web.test/api/admin/${slug.join('/')}`;
const call = (handler: typeof POST, method: string, slug: string[], body?: unknown) =>
  handler(
    new NextRequest(url(slug), { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }),
    { params: { slug } }
  );
const get = (slug: string[]) => GET(new NextRequest(url(slug)), { params: { slug } });

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
});

describe('a mutation the catch-all does not implement', () => {
  it.each([
    ['POST', ['analytics', 'reports', 'generate'], POST],
    ['POST', ['settings', 'api-keys'], POST],
    ['POST', ['settings', 'data-retention', 'backup', 'manual'], POST],
    ['POST', ['monitoring', 'alerts', 'a1', 'acknowledge'], POST],
    ['POST', ['nothing', 'here'], POST],
    // Status changes are their own routes (organizations/[orgId]/...), with the claim, status and ownership checks.
    ['POST', ['organizations', 'o1', 'suspend'], POST],
    ['POST', ['organizations', 'o1', 'deactivate'], POST],
    ['POST', ['organizations', 'o1', 'reactivate'], POST],
    ['PATCH', ['settings', 'rate-limits'], PATCH],
    ['PATCH', ['settings', 'feature-flags', 'f1'], PATCH],
    ['PATCH', ['monitoring', 'alert-rules', 'rule_api_latency'], PATCH],
    ['PATCH', ['nothing', 'here'], PATCH],
    ['DELETE', ['settings', 'api-keys', 'k1'], DELETE],
    ['DELETE', ['users', 'u1'], DELETE],
    ['DELETE', ['websites', 'w1', 'anything'], DELETE],
  ] as const)('%s %j answers 404 with an error, not success', async (method, slug, handler) => {
    const res = await call(handler, method, [...slug], {});
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({ error: expect.stringContaining(`${method} /api/admin/${slug.join('/')}`) });
    expect(body).not.toHaveProperty('success');
    expect(db.organization.update).not.toHaveBeenCalled();
  });
});

describe('invented data is no longer served', () => {
  it.each([
    [['monitoring', 'alert-rules']],
    [['monitoring', 'alert-channels']],
    [['analytics', 'billing']],
    [['analytics', 'reports']],
    [['settings', 'api-keys']],
    [['settings', 'rate-limits']],
    [['settings', 'security', 'password-policy']],
    [['settings', 'feature-flags']],
    [['settings', 'data-retention', 'backup']],
    // Served by its own route (api/admin/settings/security), never by this one.
    [['settings', 'security']],
  ])('GET %j is a 404', async (slug) => {
    expect((await get(slug)).status).toBe(404);
  });
});

describe("an organization's members", () => {
  const row = (id: string, role: string) => ({
    id,
    userId: `u_${id}`,
    role,
    customRole: null,
    user: { id: `u_${id}`, name: null, email: `${id}@x.test`, lastLoginAt: null, suspendedAt: null },
  });

  it('are its OrganizationMember rows, not the owner under an invented id', async () => {
    db.organization.findUnique.mockResolvedValue({ id: 'o1' });
    const rows = [row('m1', 'OWNER'), row('m2', 'ADMIN'), row('m3', 'MEMBER')];
    db.organizationMember.findMany.mockResolvedValue(rows);
    const res = await get(['organizations', 'o1', 'members']);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: rows });
    expect(db.organizationMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'o1', user: { deletedAt: null } } })
    );
  });

  it('404 for an unknown organization', async () => {
    db.organization.findUnique.mockResolvedValue(null);
    expect((await get(['organizations', 'nope', 'members'])).status).toBe(404);
  });

  const target = (role: string, organizationId = 'o1') => ({
    id: 'm2',
    userId: 'u2',
    role,
    organizationId,
    user: { email: 'm2@x.test' },
    organization: { name: 'Org One' },
  });

  it('changes a role, clears a custom role on promotion to owner, and audits it with the justification', async () => {
    db.organizationMember.findUnique.mockResolvedValue(target('ADMIN'));
    db.organizationMember.update.mockResolvedValue({ id: 'm2', userId: 'u2', role: 'OWNER' });
    const res = await call(PATCH, 'PATCH', ['organizations', 'o1', 'members', 'm2'], { role: 'OWNER', justification: ' handover ' });
    expect(res.status).toBe(200);
    expect(db.organizationMember.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'm2' }, data: { role: 'OWNER', customRoleId: null } }));
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ORGANIZATION_MEMBER_ROLE_CHANGED',
        resourceId: 'o1',
        justification: 'handover',
        performedBy: 'admin1',
        changes: expect.objectContaining({ from: 'ADMIN', to: 'OWNER' }),
      })
    );
  });

  it('will not demote the last owner', async () => {
    db.organizationMember.findUnique.mockResolvedValue(target('OWNER'));
    db.organizationMember.count.mockResolvedValue(1);
    const res = await call(PATCH, 'PATCH', ['organizations', 'o1', 'members', 'm2'], { role: 'MEMBER', justification: 'x' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: expect.stringMatching(/last owner/) });
    expect(db.organizationMember.update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    // Owners who can still sign in: a deleted user does not count.
    expect(db.organizationMember.count).toHaveBeenCalledWith({ where: { organizationId: 'o1', role: 'OWNER', user: { deletedAt: null } } });
  });

  it('will not remove the last owner', async () => {
    db.organizationMember.findUnique.mockResolvedValue(target('OWNER'));
    db.organizationMember.count.mockResolvedValue(1);
    const res = await call(DELETE, 'DELETE', ['organizations', 'o1', 'members', 'm2'], { justification: 'x' });
    expect(res.status).toBe(409);
    expect(db.organizationMember.delete).not.toHaveBeenCalled();
  });

  it('removes a member when another owner remains, and audits it', async () => {
    db.organizationMember.findUnique.mockResolvedValue(target('OWNER'));
    db.organizationMember.count.mockResolvedValue(2);
    const res = await call(DELETE, 'DELETE', ['organizations', 'o1', 'members', 'm2'], { justification: 'left the campaign' });
    expect(res.status).toBe(200);
    expect(db.organizationMember.delete).toHaveBeenCalledWith({ where: { id: 'm2' } });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'ORGANIZATION_MEMBER_REMOVED', justification: 'left the campaign' }));
  });

  it.each([
    ['no justification', { role: 'ADMIN' }, 400],
    ['a blank justification', { role: 'ADMIN', justification: '   ' }, 400],
    ['an unknown role', { role: 'GOD', justification: 'x' }, 400],
  ])('refuses %s', async (_what, body, status) => {
    db.organizationMember.findUnique.mockResolvedValue(target('MEMBER'));
    expect((await call(PATCH, 'PATCH', ['organizations', 'o1', 'members', 'm2'], body)).status).toBe(status);
    expect(db.organizationMember.update).not.toHaveBeenCalled();
  });

  it("404 for a member of another organization", async () => {
    db.organizationMember.findUnique.mockResolvedValue(target('MEMBER', 'o2'));
    expect((await call(PATCH, 'PATCH', ['organizations', 'o1', 'members', 'm2'], { role: 'ADMIN', justification: 'x' })).status).toBe(404);
    expect((await call(DELETE, 'DELETE', ['organizations', 'o1', 'members', 'm2'], { justification: 'x' })).status).toBe(404);
    expect(db.organizationMember.update).not.toHaveBeenCalled();
    expect(db.organizationMember.delete).not.toHaveBeenCalled();
  });
});

describe('PATCH an organization', () => {
  it('no longer changes status (that is the suspend and reactivate routes, with their claims and audit)', async () => {
    const res = await call(PATCH, 'PATCH', ['organizations', 'o1'], { status: 'suspended', justification: 'x' });
    expect(res.status).toBe(400);
    expect(db.organization.update).not.toHaveBeenCalled();
  });

  it('sets white label only with a justification, and audits it', async () => {
    expect((await call(PATCH, 'PATCH', ['organizations', 'o1'], { whiteLabel: true })).status).toBe(400);
    db.organization.findUnique.mockResolvedValue({ id: 'o1', name: 'Org One', whiteLabel: false });
    db.organization.update.mockResolvedValue({ id: 'o1', whiteLabel: true });
    const res = await call(PATCH, 'PATCH', ['organizations', 'o1'], { whiteLabel: true, justification: 'contract signed' });
    expect(res.status).toBe(200);
    expect(db.organization.update).toHaveBeenCalledWith(expect.objectContaining({ data: { whiteLabel: true } }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WHITE_LABEL_ENABLED', justification: 'contract signed', performedBy: 'admin1' }));
  });
});

describe('an organization or website detail, read by id (LIVE-17, LIVE-20)', () => {
  it('is not found when the database agrees', async () => {
    mockOrgById.mockResolvedValue(null);
    mockSiteById.mockResolvedValue(null);
    expect((await get(['organizations', 'o9'])).status).toBe(404);
    expect((await get(['websites', 'w9'])).status).toBe(404);
  });

  it('is read by id, not from the snapshot (which misses all but the newest 500)', async () => {
    mockOrgById.mockResolvedValue({ id: 'o9', name: 'Old County' });
    mockSiteById.mockResolvedValue({ id: 'w9', name: 'Old Site' });
    db.website.findUnique.mockResolvedValue({ mode: 'NORMAL', archivedAt: null });
    const org = await get(['organizations', 'o9']);
    expect(org.status).toBe(200);
    expect(await org.json()).toMatchObject({ id: 'o9', name: 'Old County' });
    const site = await get(['websites', 'w9']);
    expect(site.status).toBe(200);
    expect(await site.json()).toMatchObject({ id: 'w9', name: 'Old Site', mode: 'NORMAL', archivedAt: null });
    const { getAdminSnapshot } = jest.requireMock('@/lib/admin-live') as { getAdminSnapshot: jest.Mock };
    expect(getAdminSnapshot).not.toHaveBeenCalled();
  });

  it('is unavailable, not deleted, when the database cannot say', async () => {
    mockOrgById.mockRejectedValue(new Error('pool timeout'));
    expect((await get(['organizations', 'o9'])).status).toBe(503);
  });
});
