/**
 * @jest-environment node
 *
 * Suspend, deactivate and reactivate an organization (lib/admin-org-status),
 * shared by the web's routes and the app's (MOB-32): the rules, a write
 * conditional on the status read (and the one expected), the audit entry,
 * the cascade's event; and the preview of what the change reaches below,
 * through effective status as the cascade computes it.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body, json: async () => body }) },
}));
const db = {
  organization: { findFirst: jest.fn(), updateMany: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
  organizationAncestry: { findMany: jest.fn() },
  organizationOwnership: { findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn() }));
const mockAudit = jest.fn();
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => mockAudit(...a) }));
const mockEmit = jest.fn();
jest.mock('@/lib/domain-events', () => ({ emitDomainEvent: (...a: unknown[]) => mockEmit(...a) }));
const mockUser = jest.fn();
jest.mock('@/lib/request-session', () => ({ getRequestUserId: () => mockUser() }));
const mockCan = jest.fn();
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: (...a: unknown[]) => mockCan(...a) }));

const mockClose = jest.fn(async (..._a: unknown[]) => undefined);
const mockReopen = jest.fn(async (..._a: unknown[]) => 0);
jest.mock('@/lib/billing/lifecycle', () => ({ closeOrgSubscription: (...a: unknown[]) => mockClose(...a), reopenClosedSubscriptions: (...a: unknown[]) => mockReopen(...a) }));
import { CHANGED_FIRST, cascadePreview, changeOrganizationStatus } from '@/lib/admin-org-status';
import { POST as SUSPEND } from '@/app/api/admin/organizations/[orgId]/suspend/route';
import { POST as DEACTIVATE } from '@/app/api/admin/organizations/[orgId]/deactivate/route';
import { POST as REACTIVATE } from '@/app/api/admin/organizations/[orgId]/reactivate/route';

type Res = { status: number; body: Record<string, unknown> };
const ORG = { id: 'o1', name: 'County Party', ownStatus: 'ACTIVE', suspendedByOrgId: null };
const NOW = new Date('2026-12-11T10:00:00Z');
const post = (body: unknown) => ({ json: async () => body }) as never;

beforeEach(() => {
  jest.clearAllMocks();
  db.organization.findFirst.mockResolvedValue(ORG);
  db.organization.updateMany.mockResolvedValue({ count: 1 });
  mockAudit.mockResolvedValue(undefined);
  mockEmit.mockResolvedValue({ ok: true, jobId: 'j1' });
  mockUser.mockResolvedValue('admin1');
  mockCan.mockResolvedValue(true);
});

describe('changeOrganizationStatus', () => {
  it('suspends an active organization: conditional on what was read, stamped, audited, the cascade told', async () => {
    const result = await changeOrganizationStatus({ action: 'suspend', orgId: 'o1', actorId: 'admin1', justification: 'Fraud report', changes: { channel: 'mobile', deviceId: 'd1' }, now: NOW });
    expect(result).toEqual({ ok: true, organization: { id: 'o1', name: 'County Party', ownStatus: 'SUSPENDED' } });
    expect(db.organization.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'o1', deletedAt: null } }));
    expect(db.organization.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', deletedAt: null, ownStatus: 'ACTIVE', suspendedByOrgId: null },
      data: { ownStatus: 'SUSPENDED', suspendedAt: NOW, suspendedByOrgId: null },
    });
    expect(mockAudit).toHaveBeenCalledWith({
      action: 'ORGANIZATION_SUSPENDED',
      resourceType: 'Organization',
      resourceId: 'o1',
      resourceName: 'County Party',
      performedBy: 'admin1',
      justification: 'Fraud report',
      changes: { channel: 'mobile', deviceId: 'd1', previousStatus: 'ACTIVE', ownStatus: 'SUSPENDED' },
      status: 'success',
    });
    expect(mockEmit).toHaveBeenCalledWith('org.suspended', { orgId: 'o1', actorUserId: 'admin1', source: 'admin.suspend' });
  });

  it('BILL-19: deactivating ends its subscription at the period end; suspending and reactivating do not', async () => {
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'ACTIVE' });
    await changeOrganizationStatus({ action: 'suspend', orgId: 'o1', actorId: 'admin1', justification: 'x' });
    expect(mockClose).not.toHaveBeenCalled();
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'SUSPENDED' });
    await changeOrganizationStatus({ action: 'reactivate', orgId: 'o1', actorId: 'admin1', justification: 'x' });
    expect(mockClose).not.toHaveBeenCalled();
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'ACTIVE' });
    await changeOrganizationStatus({ action: 'deactivate', orgId: 'o1', actorId: 'admin1', justification: 'x' });
    expect(mockClose).toHaveBeenCalledWith('o1', 'organization deactivated');
    // Only reactivating a deactivated one renews (a suspension never ended anything).
    expect(mockReopen).not.toHaveBeenCalled();
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'DEACTIVATED' });
    await changeOrganizationStatus({ action: 'reactivate', orgId: 'o1', actorId: 'admin1', justification: 'x' });
    expect(mockReopen).toHaveBeenCalledWith('o1');
  });

  it('reactivating clears the stamp and any organization’s claim on it, conditional on the status read', async () => {
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'SUSPENDED' });
    await changeOrganizationStatus({ action: 'reactivate', orgId: 'o1', actorId: 'admin1', justification: 'x' });
    expect(db.organization.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', deletedAt: null, ownStatus: 'SUSPENDED', suspendedByOrgId: null },
      data: { ownStatus: 'ACTIVE', suspendedAt: null, suspendedByOrgId: null },
    });
    expect(mockEmit).toHaveBeenCalledWith('org.reactivated', expect.objectContaining({ source: 'admin.reactivate' }));
  });

  it.each([
    ['suspend', 'SUSPENDED', 'Only an active organization can be suspended'],
    ['suspend', 'DEACTIVATED', 'Only an active organization can be suspended'],
    ['reactivate', 'ACTIVE', 'The organization is already active'],
    ['deactivate', 'DEACTIVATED', 'The organization is already deactivated'],
  ] as const)('refuses to %s one that is %s', async (action, ownStatus, error) => {
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus });
    expect(await changeOrganizationStatus({ action, orgId: 'o1', actorId: 'admin1', justification: 'x' })).toEqual({ ok: false, status: 409, error });
    expect(db.organization.updateMany).not.toHaveBeenCalled();
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it.each([
    ['suspend', 'SUSPENDED', 'SUSPENDED'],
    ['deactivate', 'DEACTIVATED', 'DEACTIVATED'],
  ] as const)('takes over an owner’s decision: %s one an owner made %s, so its REACTIVATE can’t lift it', async (action, ownStatus, to) => {
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus, suspendedByOrgId: 'parentA' });
    expect(await changeOrganizationStatus({ action, orgId: 'o1', actorId: 'admin1', justification: 'x', now: NOW })).toMatchObject({ ok: true, organization: { ownStatus: to } });
    expect(db.organization.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', deletedAt: null, ownStatus, suspendedByOrgId: 'parentA' },
      data: { ownStatus: to, suspendedAt: NOW, suspendedByOrgId: null },
    });
  });

  it('refuses when it isn’t as the asker saw it (a suspended one deactivated meanwhile)', async () => {
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'DEACTIVATED' });
    expect(await changeOrganizationStatus({ action: 'reactivate', orgId: 'o1', actorId: 'admin1', justification: 'x', expectedStatus: 'SUSPENDED' })).toEqual({ ok: false, status: 409, error: CHANGED_FIRST });
    expect(db.organization.updateMany).not.toHaveBeenCalled();
  });

  it('changed between the read and the write: refused, nothing else happens', async () => {
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'SUSPENDED' });
    db.organization.updateMany.mockResolvedValue({ count: 0 });
    expect(await changeOrganizationStatus({ action: 'reactivate', orgId: 'o1', actorId: 'admin1', justification: 'x' })).toEqual({ ok: false, status: 409, error: CHANGED_FIRST });
    expect(mockAudit).not.toHaveBeenCalled();
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it('an unknown or deleted organization is a 404', async () => {
    db.organization.findFirst.mockResolvedValue(null);
    expect(await changeOrganizationStatus({ action: 'reactivate', orgId: 'gone', actorId: 'admin1', justification: 'x' })).toMatchObject({ ok: false, status: 404 });
  });
});

describe('cascadePreview: what a change reaches below, through effective status', () => {
  // County (o1) > Ward 1, Ward 2, Ward 3, Ward 4; Ward 4 > Precinct 9. Ward 3 is under State too (a co-parent), which is deactivated.
  const below = [
    { id: 'w1', name: 'Ward 1', ownStatus: 'ACTIVE' },
    { id: 'w2', name: 'Ward 2', ownStatus: 'SUSPENDED' },
    { id: 'w3', name: 'Ward 3', ownStatus: 'ACTIVE' },
    { id: 'w4', name: 'Ward 4', ownStatus: 'SUSPENDED' },
    { id: 'p9', name: 'Precinct 9', ownStatus: 'ACTIVE' },
  ];
  const up = (descendantId: string, ancestorId: string, ownStatus: string) => ({ descendantId, ancestorId, ancestor: { ownStatus } });
  function tree(countyStatus: string) {
    db.organizationAncestry.findMany
      .mockResolvedValueOnce(below.map((b) => ({ descendantId: b.id })))
      .mockResolvedValueOnce([
        up('w1', 'o1', countyStatus),
        up('w2', 'o1', countyStatus),
        up('w3', 'o1', countyStatus),
        up('w3', 'state', 'DEACTIVATED'),
        up('w4', 'o1', countyStatus),
        up('p9', 'o1', countyStatus),
        up('p9', 'w4', 'SUSPENDED'),
      ]);
    db.organization.findMany.mockResolvedValue(below);
  }

  it('suspend reaches those below still active, not those already down by themselves or another above', async () => {
    tree('ACTIVE');
    const p = await cascadePreview('o1', 'suspend');
    expect(p.descendantCount).toBe(5);
    expect(p.affected.map((a) => a.id)).toEqual(['w1']);
    expect(Object.fromEntries(p.untouched.map((u) => [u.id, u.reason]))).toEqual({
      w2: 'Already suspended itself',
      w3: 'Under another organization that is suspended or deactivated',
      w4: 'Already suspended itself',
      p9: 'Under another organization that is suspended or deactivated',
    });
    expect(db.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: below.map((b) => b.id) }, deletedAt: null } }));
  });

  it('reactivate gives access back to those active by themselves with nothing else down above', async () => {
    tree('SUSPENDED');
    const p = await cascadePreview('o1', 'reactivate');
    expect(p.affected.map((a) => a.id)).toEqual(['w1']);
    expect(p.untouched.map((u) => u.id)).toEqual(['w2', 'w3', 'w4', 'p9']);
  });

  it('a deactivation above outranks a suspension: deactivating reaches the suspended too', async () => {
    tree('ACTIVE');
    expect((await cascadePreview('o1', 'deactivate')).affected.map((a) => a.id)).toEqual(['w1', 'w2', 'w4', 'p9']);
  });

  it('nothing below: nothing to load', async () => {
    db.organizationAncestry.findMany.mockResolvedValueOnce([]);
    expect(await cascadePreview('o1', 'suspend')).toEqual({ descendantCount: 0, affected: [], untouched: [] });
    expect(db.organization.findMany).not.toHaveBeenCalled();
  });
});

describe('the web’s routes', () => {
  it('refuse without the claim, audited with the route’s _DENIED name', async () => {
    mockCan.mockResolvedValue(false);
    const res = (await SUSPEND(post({ justification: 'Fraud report' }), { params: { orgId: 'o1' } })) as unknown as Res;
    expect(res.status).toBe(403);
    expect(mockCan).toHaveBeenCalledWith('admin1', 'system_admin_portal:organizations:suspend');
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'ORGANIZATION_SUSPEND_DENIED', resourceId: 'o1', status: 'failure' }));
    expect(db.organization.updateMany).not.toHaveBeenCalled();
  });

  it('need a session and a justification; a body that isn’t JSON is a 400', async () => {
    mockUser.mockResolvedValue(null);
    expect(((await SUSPEND(post({ justification: 'x' }), { params: { orgId: 'o1' } })) as unknown as Res).status).toBe(401);
    mockUser.mockResolvedValue('admin1');
    for (const body of [{}, { justification: '   ' }, { justification: 7 }, null]) {
      expect(((await SUSPEND(post(body), { params: { orgId: 'o1' } })) as unknown as Res).status).toBe(400);
    }
    const broken = { json: async () => { throw new SyntaxError('Unexpected token'); } } as never;
    expect(((await REACTIVATE(broken, { params: { orgId: 'o1' } })) as unknown as Res).status).toBe(400);
    expect(db.organization.updateMany).not.toHaveBeenCalled();
  });

  it('answer with the organization as changed, or the rule’s refusal', async () => {
    const res = (await DEACTIVATE(post({ justification: 'Closed down' }), { params: { orgId: 'o1' } })) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { id: 'o1', ownStatus: 'DEACTIVATED' } });
    expect(mockCan).toHaveBeenCalledWith('admin1', 'system_admin_portal:organizations:deactivate');
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'SUSPENDED' });
    expect((await REACTIVATE(post({ justification: 'Cleared' }), { params: { orgId: 'o1' } })) as unknown as Res).toMatchObject({ status: 200, body: { ownStatus: 'ACTIVE' } });
    expect(mockCan).toHaveBeenLastCalledWith('admin1', 'system_admin_portal:organizations:reactivate');
    db.organization.findFirst.mockResolvedValue({ ...ORG, ownStatus: 'DEACTIVATED' });
    expect(((await DEACTIVATE(post({ justification: 'Closed down' }), { params: { orgId: 'o1' } })) as unknown as Res).status).toBe(409);
  });

  it('name the organizations above, so their open hierarchy pages follow (LIVE-16)', async () => {
    db.organization.findUnique.mockResolvedValue({ parentId: 'p1' });
    db.organizationOwnership.findMany.mockResolvedValue([{ parentOrgId: 'p1' }, { parentOrgId: 'p2' }]);
    const res = (await SUSPEND(post({ justification: 'Fraud report' }), { params: { orgId: 'o1' } })) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { id: 'o1', aboveOrgIds: ['p1', 'p2'] } });
    expect(db.organizationOwnership.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { childOrgId: 'o1', status: 'ACTIVE' } }));
  });

  it('a failed lookup of those never fails the change that was made', async () => {
    db.organization.findUnique.mockRejectedValue(new Error('pool timeout'));
    db.organizationOwnership.findMany.mockResolvedValue([]);
    const res = (await SUSPEND(post({ justification: 'Fraud report' }), { params: { orgId: 'o1' } })) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { id: 'o1', aboveOrgIds: [] } });
  });
});
