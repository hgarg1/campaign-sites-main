/**
 * @jest-environment node
 *
 * MOB-32: Organizations in the admin workspace. Each route behind
 * requireMobileAdmin with the web's claim (refusals audited with the web's
 * _DENIED names on the organization); suspend needs a reason, then the
 * passkey step-up for this organization; reactivate a reason only; the
 * web's rules and audit (lib/admin-org-status) with the channel and device.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body, json: async () => body }) },
}));
const mockGuard = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({
  CAPABILITY_CLAIMS: {
    organizations: 'system_admin_portal:organizations:read',
    suspendOrganizations: 'system_admin_portal:organizations:suspend',
    reactivateOrganizations: 'system_admin_portal:organizations:reactivate',
  },
  requireMobileAdmin: (...a: unknown[]) => mockGuard(...a),
  mobileChanges: (deviceId: string, extra: Record<string, unknown> = {}) => ({ ...extra, channel: 'mobile', deviceId }),
}));
const mockStepUp = jest.fn();
jest.mock('@/lib/mobile-step-up', () => ({ requireStepUp: (...a: unknown[]) => mockStepUp(...a) }));
const mockChange = jest.fn();
const mockPreview = jest.fn();
jest.mock('@/lib/admin-org-status', () => ({
  changeOrganizationStatus: (...a: unknown[]) => mockChange(...a),
  cascadePreview: (...a: unknown[]) => mockPreview(...a),
}));
jest.mock('@/lib/admin-passkeys', () => ({ MAX_JUSTIFICATION: 500 }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn() }));
const mockEffective = jest.fn();
jest.mock('@/lib/org-cascade', () => ({
  ...jest.requireActual('@/lib/org-cascade'),
  effectiveStatuses: (...a: unknown[]) => mockEffective(...a),
}));
const db = {
  organization: { count: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn() },
  organizationMember: { count: jest.fn() },
  organizationAncestry: { findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
const mockAudit = jest.fn();
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => mockAudit(...a) }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { GET as LIST } from '@/app/api/mobile/admin/organizations/route';
import { GET as DETAIL } from '@/app/api/mobile/admin/organizations/[id]/route';
import { POST as SUSPEND } from '@/app/api/mobile/admin/organizations/[id]/suspend/route';
import { POST as REACTIVATE } from '@/app/api/mobile/admin/organizations/[id]/reactivate/route';

type Res = { status: number; body: Record<string, unknown> };
const ME = { ok: true, userId: 'admin1', deviceId: 'dev-mine', permissions: { allowedClaims: [] } };
const REASON = 'Fraud reported by the treasurer';
const post = (body: unknown) => ({ json: async () => body }) as never;
const get = (url: string) => ({ nextUrl: new URL(url, 'https://campaign-sites.com') }) as never;
const P = { params: { id: 'o1' } };

beforeEach(() => {
  jest.clearAllMocks();
  mockGuard.mockResolvedValue(ME);
  mockStepUp.mockResolvedValue(null);
  mockAudit.mockResolvedValue(undefined);
  mockChange.mockResolvedValue({ ok: true, organization: { id: 'o1', name: 'County Party', ownStatus: 'SUSPENDED' } });
});

describe('the guard', () => {
  it('each route asks for the web’s claim; the actions’ refusals are audited on the organization', async () => {
    const refusal = { status: 403, body: { code: 'missing_claim' } };
    mockGuard.mockResolvedValue({ ok: false, error: refusal });
    expect(await LIST(get('/x'))).toBe(refusal);
    expect(await DETAIL(get('/x'), P)).toBe(refusal);
    expect(await SUSPEND(post({ justification: REASON }), P)).toBe(refusal);
    expect(await REACTIVATE(post({ justification: REASON }), P)).toBe(refusal);
    expect(mockGuard.mock.calls.map((c) => c[1])).toEqual([
      'system_admin_portal:organizations:read',
      'system_admin_portal:organizations:read',
      'system_admin_portal:organizations:suspend',
      'system_admin_portal:organizations:reactivate',
    ]);
    expect(mockGuard.mock.calls[2][2]).toEqual({ action: 'ORGANIZATION_SUSPEND_DENIED', resourceType: 'Organization', resourceId: 'o1', resourceName: 'Unknown' });
    expect(mockGuard.mock.calls[3][2]).toEqual({ action: 'ORGANIZATION_REACTIVATE_DENIED', resourceType: 'Organization', resourceId: 'o1', resourceName: 'Unknown' });
    expect(mockChange).not.toHaveBeenCalled();
  });
});

describe('the list and one organization', () => {
  it('searches by name or slug, newest first, 25 a page, capped; each with its effective status', async () => {
    db.organization.count.mockResolvedValue(2);
    db.organization.findMany.mockResolvedValue([
      { id: 'o1', name: 'County Party', slug: 'county', ownStatus: 'SUSPENDED', _count: { members: 4, websites: 2 } },
      { id: 'w1', name: 'Ward 1', slug: 'ward-1', ownStatus: 'ACTIVE', _count: { members: 1, websites: 0 } },
    ]);
    mockEffective.mockResolvedValue(new Map([['o1', 'SUSPENDED'], ['w1', 'SUSPENDED']]));
    const res = (await LIST(get(`/api/mobile/admin/organizations?q=${'c'.repeat(300)}&page=3`))) as unknown as Res;
    const where = { deletedAt: null, OR: [{ name: { contains: 'c'.repeat(100), mode: 'insensitive' } }, { slug: { contains: 'c'.repeat(100), mode: 'insensitive' } }] };
    expect(db.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ where, skip: 50, take: 25 }));
    expect(mockEffective).toHaveBeenCalledWith(['o1', 'w1']);
    expect(res.body).toEqual({
      organizations: [
        { id: 'o1', name: 'County Party', slug: 'county', status: 'suspended', ownStatus: 'suspended', memberCount: 4, websiteCount: 2 },
        // Active itself, suspended through an organization above.
        { id: 'w1', name: 'Ward 1', slug: 'ward-1', status: 'suspended', ownStatus: 'active', memberCount: 1, websiteCount: 0 },
      ],
      total: 2,
      page: 3,
      pageSize: 25,
    });
  });

  const WARD = {
    id: 'w1', name: 'Ward 1', slug: 'ward-1', ownStatus: 'ACTIVE', createdAt: new Date('2026-01-02T00:00:00Z'), suspendedAt: null,
    suspendedByOrgId: null, parent: { id: 'o1', name: 'County Party' },
    members: [{ user: { id: 'u1', name: 'Pat', email: 'pat@example.org' } }],
    _count: { members: 3, websites: 1, children: 12 },
    websites: [{ id: 'site1', name: 'Ward 1 Home', mode: 'MAINTENANCE', liveReleaseId: 'rel_1' }],
  };

  it('shows one: its own and effective status, what holds it down, and what its action reaches below, and only that', async () => {
    db.organization.findFirst.mockResolvedValue(WARD);
    db.organizationMember.count.mockResolvedValue(5);
    // Suspended County above it, and further up a deactivated State: the deactivation sets its effective status.
    db.organizationAncestry.findMany.mockResolvedValue([
      { ancestor: { id: 'o1', name: 'County Party', ownStatus: 'SUSPENDED' } },
      { ancestor: { id: 's1', name: 'State Party', ownStatus: 'DEACTIVATED' } },
    ]);
    mockPreview.mockResolvedValue({
      descendantCount: 12,
      affected: Array.from({ length: 11 }, (_, i) => ({ id: `c${i}`, name: `Precinct ${i}`, status: 'ACTIVE' })),
      untouched: [{ id: 'x', name: 'X', status: 'SUSPENDED', reason: 'r' }],
    });
    const res = (await DETAIL(get('/x'), { params: { id: 'w1' } })) as unknown as Res;
    expect(mockPreview).toHaveBeenCalledWith('w1', 'suspend');
    expect(db.organization.findUnique).not.toHaveBeenCalled();
    expect(res.body).toStrictEqual({
      id: 'w1', name: 'Ward 1', slug: 'ward-1', status: 'deactivated', ownStatus: 'active',
      heldBy: { id: 's1', name: 'State Party', status: 'deactivated' }, decidedBy: null,
      createdAt: '2026-01-02T00:00:00.000Z', suspendedAt: null, parent: { id: 'o1', name: 'County Party' },
      owners: [{ id: 'u1', name: 'Pat', email: 'pat@example.org' }], ownerCount: 5, memberCount: 3, websiteCount: 1, childCount: 12,
      // MOB-37: its newest websites, with how each stands.
      websites: [{ id: 'site1', name: 'Ward 1 Home', mode: 'maintenance', live: true }],
      reach: {
        action: 'suspend', descendantCount: 12, affectedCount: 11,
        affected: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, name: `Precinct ${i}` })), untouchedCount: 1,
      },
    });
    // Owners and members leave deleted accounts out.
    expect(db.organization.findFirst.mock.calls[0][0].select.members.where).toEqual({ role: 'OWNER', user: { deletedAt: null } });
    expect(db.organization.findFirst.mock.calls[0][0].select.websites).toEqual({ orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, name: true, mode: true, liveReleaseId: true } });
  });

  it('suspended by a decision of an organization above: says which; deactivated: no action, no preview', async () => {
    db.organization.findFirst.mockResolvedValue({ ...WARD, ownStatus: 'SUSPENDED', suspendedAt: new Date('2026-12-01T00:00:00Z'), suspendedByOrgId: 'o1' });
    db.organizationMember.count.mockResolvedValue(1);
    db.organizationAncestry.findMany.mockResolvedValue([]);
    db.organization.findUnique.mockResolvedValue({ id: 'o1', name: 'County Party' });
    mockPreview.mockResolvedValue({ descendantCount: 0, affected: [], untouched: [] });
    const res = (await DETAIL(get('/x'), { params: { id: 'w1' } })) as unknown as Res;
    expect(res.body).toMatchObject({ status: 'suspended', ownStatus: 'suspended', heldBy: null, decidedBy: { id: 'o1', name: 'County Party' }, suspendedAt: '2026-12-01T00:00:00.000Z', reach: { action: 'reactivate' } });

    mockPreview.mockClear();
    db.organization.findFirst.mockResolvedValue({ ...WARD, ownStatus: 'DEACTIVATED' });
    expect(((await DETAIL(get('/x'), { params: { id: 'w1' } })) as unknown as Res).body).toMatchObject({ status: 'deactivated', reach: null });
    expect(mockPreview).not.toHaveBeenCalled();

    // Active again: an old decision no longer stands.
    db.organization.findFirst.mockResolvedValue({ ...WARD, suspendedByOrgId: 'o1', suspendedAt: new Date() });
    mockPreview.mockResolvedValue({ descendantCount: 0, affected: [], untouched: [] });
    expect(((await DETAIL(get('/x'), { params: { id: 'w1' } })) as unknown as Res).body).toMatchObject({ decidedBy: null, suspendedAt: null });
  });

  it('an unknown or deleted organization is a 404; an error a plain 500', async () => {
    db.organization.findFirst.mockResolvedValue(null);
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).status).toBe(404);
    expect(db.organization.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'o1', deletedAt: null } }));
    db.organization.findFirst.mockRejectedValue(new Error('db down: secret'));
    expect(await DETAIL(get('/x'), P)).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t load this organization. Try again.' } }));
  });
});

describe('suspend and reactivate', () => {
  it('suspend needs a reason first (keeping the confirmation), then the step-up for this organization', async () => {
    expect(((await SUSPEND(post({ justification: 'short' }), P)) as unknown as Res).status).toBe(400);
    expect(mockStepUp).not.toHaveBeenCalled();
    const res = (await SUSPEND(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { status: 'suspended' } });
    expect(mockStepUp).toHaveBeenCalledWith(ME, { action: 'suspend_organization', target: 'o1' });
    expect(mockChange).toHaveBeenCalledWith({ action: 'suspend', orgId: 'o1', actorId: 'admin1', justification: REASON, expectedStatus: 'ACTIVE', changes: { channel: 'mobile', deviceId: 'dev-mine' } });
  });

  it('without the step-up nothing changes, and the attempt is audited', async () => {
    const need = { status: 403, body: { code: 'step_up_required' } };
    mockStepUp.mockResolvedValue(need);
    expect(await SUSPEND(post({ justification: REASON }), P)).toBe(need);
    expect(mockChange).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'ORGANIZATION_SUSPEND_DENIED', resourceId: 'o1', errorMessage: 'Step-up required', changes: { channel: 'mobile', deviceId: 'dev-mine' } }));
  });

  it('the rules’ refusals come back as they are', async () => {
    mockChange.mockResolvedValue({ ok: false, status: 409, error: 'Someone changed the organization first' });
    expect(await SUSPEND(post({ justification: REASON }), P)).toEqual(expect.objectContaining({ status: 409, body: { error: 'Someone changed the organization first' } }));
  });

  it('reactivate needs a reason but no step-up', async () => {
    const res = (await REACTIVATE(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { status: 'active' } });
    expect(mockStepUp).not.toHaveBeenCalled();
    // Only a suspended one: a deactivated one is reactivated on the web.
    expect(mockChange).toHaveBeenCalledWith(expect.objectContaining({ action: 'reactivate', orgId: 'o1', expectedStatus: 'SUSPENDED' }));
    expect(((await REACTIVATE(post(null), P)) as unknown as Res).status).toBe(400);
  });

  it('an error is a plain 500, audited', async () => {
    mockChange.mockRejectedValue(new Error('db down: secret'));
    expect(await SUSPEND(post({ justification: REASON }), P)).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t suspend this organization. Try again.' } }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'ORGANIZATION_SUSPEND_ERROR', resourceId: 'o1', status: 'failure' }));
    expect(await REACTIVATE(post({ justification: REASON }), P)).toEqual(expect.objectContaining({ status: 500 }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'ORGANIZATION_REACTIVATE_ERROR' }));
  });
});
