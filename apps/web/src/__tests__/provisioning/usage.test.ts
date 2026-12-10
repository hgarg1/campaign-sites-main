/**
 * @jest-environment node
 *
 * PW-408: usage metering. Months, the nightly schedule, and who may see or
 * recompute usage, with the database faked. The sums over real rows are a
 * sim scenario (`sim/scenarios-usage.ts`).
 */
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';

const db = {
  $queryRaw: jest.fn(),
  lLMLog: { groupBy: jest.fn() },
  siteAsset: { groupBy: jest.fn() },
  usageRollup: { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() },
  organization: { findUnique: jest.fn(), findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/org-integrations', () => ({ orgAccess: jest.fn() }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
const PLAN_USAGE = { plan: { key: 'starter', name: 'Starter' }, standing: 'good' };
const mockPlanUsage = jest.fn(async (_orgId: string, _view: string) => PLAN_USAGE);
jest.mock('@/lib/billing/plan-usage', () => ({ planUsage: (orgId: string, view: string) => mockPlanUsage(orgId, view) }));

import { logger } from '@/lib/logger';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { orgAccess } from '@/lib/org-integrations';
import { addMonths, isMonth, monthOf, monthRange, nightlyRollups, rollupMonth, usageReport } from '@/lib/usage';
import { formatBytes, formatUsd, monthLabel } from '@/lib/usage-format';
import { GET as tenantUsage } from '@/app/api/tenant/[orgId]/usage/route';
import { GET as adminMonth, POST as adminRecompute } from '@/app/api/admin/usage/route';

const auth = requireAdmin as jest.Mock;
const access = orgAccess as jest.Mock;
const NOW = new Date('2026-12-02T03:20:00Z');

function quiet() {
  db.$queryRaw.mockResolvedValue([]);
  db.lLMLog.groupBy.mockResolvedValue([]);
  db.siteAsset.groupBy.mockResolvedValue([]);
  db.usageRollup.findMany.mockResolvedValue([]);
  db.usageRollup.findUnique.mockResolvedValue(null);
  db.usageRollup.upsert.mockResolvedValue({});
  db.organization.findMany.mockResolvedValue([]);
}

beforeEach(() => {
  jest.clearAllMocks();
  quiet();
});

describe('months', () => {
  it('are calendar months in UTC', () => {
    expect(monthOf(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
    expect(monthOf(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01');
    expect(monthRange('2026-12')).toEqual({ start: new Date('2026-12-01T00:00:00Z'), end: new Date('2027-01-01T00:00:00Z') });
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });

  it('only YYYY-MM is a month', () => {
    for (const ok of ['2026-01', '2026-12']) expect(isMonth(ok)).toBe(true);
    for (const bad of ['2026-13', '2026-00', '2026-1', '26-01', '2026-01-01', 202601, null]) expect(isMonth(bad)).toBe(false);
  });

  it('display helpers', () => {
    expect(monthLabel('2026-12')).toBe('December 2026');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(1536 * 1024 * 1024)).toBe('1.5 GB');
    expect(formatUsd(1.5)).toBe('$1.50');
    expect(formatUsd(0.0042)).toBe('$0.0042');
  });
});

describe('rollups', () => {
  it('counts cost from LLMLog and runs from BuildJob, per org', async () => {
    db.$queryRaw.mockResolvedValue([{ orgId: 'o1', runs: 2n, stages: 9n, editor: 4n }]);
    db.lLMLog.groupBy.mockResolvedValue([{ organizationId: 'o1', _count: { _all: 12 }, _sum: { costUsd: new Prisma.Decimal('3.141500') } }]);
    db.siteAsset.groupBy.mockResolvedValue([{ organizationId: 'o2', _sum: { sizeBytes: 4096 } }]);
    db.usageRollup.findMany.mockResolvedValue([{ organizationId: 'o3' }]);
    expect(await rollupMonth('2026-11', { now: NOW })).toEqual({ month: '2026-11', orgs: 3 });
    const byOrg = Object.fromEntries(db.usageRollup.upsert.mock.calls.map(([a]) => [a.create.organizationId, a.create]));
    expect(byOrg.o1).toMatchObject({ month: '2026-11', runs: 2, buildStages: 9, editorActions: 4, llmCalls: 12, storageBytes: 0n, bandwidthBytes: null });
    expect(String(byOrg.o1.llmCostUsd)).toBe('3.1415');
    expect(byOrg.o2).toMatchObject({ runs: 0, storageBytes: 4096n });
    // An org whose usage disappeared (a recompute) is brought down to zero, not left as it was.
    expect(byOrg.o3).toMatchObject({ runs: 0, llmCalls: 0 });
  });

  it('a future month is refused', async () => {
    await expect(rollupMonth('2027-01', { now: NOW })).rejects.toThrow(/future/);
    await expect(rollupMonth('2026-1', { now: NOW })).rejects.toThrow(/Not a month/);
  });

  it('the nightly sweep runs at 03:00 UTC, with last month too in the first three days', async () => {
    expect(await nightlyRollups({ now: new Date('2026-12-02T04:00:00Z') })).toEqual({ skipped: 1 });
    expect(db.usageRollup.findMany).not.toHaveBeenCalled();
    expect(await nightlyRollups({ now: NOW })).toMatchObject({ months: 2 });
    expect(db.usageRollup.findMany.mock.calls.map(([a]) => a.where.month)).toEqual(['2026-11', '2026-12']);
    db.usageRollup.findMany.mockClear();
    expect(await nightlyRollups({ now: new Date('2026-12-04T03:00:00Z') })).toMatchObject({ months: 1 });
  });

  it('the report reads past months from rollups and computes only the missing ones', async () => {
    db.organization.findUnique.mockResolvedValue({ createdAt: new Date('2026-10-15T00:00:00Z') });
    db.usageRollup.findMany.mockImplementation(async ({ where }: { where: { month: unknown } }) =>
      typeof where.month === 'object'
        ? [{ month: '2026-11', runs: 3, buildStages: 12, editorActions: 1, llmCalls: 20, llmCostUsd: new Prisma.Decimal('2.5'), storageBytes: 10n, bandwidthBytes: null, computedAt: NOW }]
        : [],
    );
    db.organization.findMany.mockResolvedValue([{ id: 'o1' }]);
    db.usageRollup.findUnique.mockResolvedValue({ month: '2026-10', runs: 0, buildStages: 0, editorActions: 0, llmCalls: 0, llmCostUsd: new Prisma.Decimal(0), storageBytes: 0n, bandwidthBytes: null, computedAt: NOW });
    const r = await usageReport('o1', NOW);
    expect(r.month).toBe('2026-12');
    expect(r.limits).toEqual(PLAN_USAGE);
    expect(mockPlanUsage).toHaveBeenCalledWith('o1', 'member');
    expect(r.history.map((m) => [m.month, m.runs, m.llmCostUsd])).toEqual([['2026-11', 3, 2.5], ['2026-10', 0, 0]]);
    // October was missing, so it was computed and stored for this org; November was not recomputed.
    expect(db.usageRollup.upsert).toHaveBeenCalledTimes(1);
    expect(db.usageRollup.upsert.mock.calls[0][0].where).toEqual({ organizationId_month: { organizationId: 'o1', month: '2026-10' } });
  });
});

describe('routes', () => {
  const params = { params: { orgId: 'o1' } };

  it('the tenant route needs membership of the org', async () => {
    access.mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    expect((await tenantUsage(new Request('http://x'), params)).status).toBe(403);
    expect(access).toHaveBeenCalledWith('o1');
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('a member gets the report, with the plan beside it (BILL-5)', async () => {
    access.mockResolvedValue({ ok: true, userId: 'u1', role: 'MEMBER' });
    db.organization.findUnique.mockResolvedValue({ createdAt: new Date() });
    const res = await tenantUsage(new Request('http://x'), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ limits: PLAN_USAGE, history: [], current: { runs: 0, bandwidthBytes: null } });
    expect(body).not.toHaveProperty('apiCallsLimit');
    expect(mockPlanUsage).toHaveBeenLastCalledWith('o1', 'member');
  });

  it.each([['OWNER'], ['ADMIN']])('an %s sees the account details (B7)', async (role) => {
    access.mockResolvedValue({ ok: true, userId: 'u1', role });
    db.organization.findUnique.mockResolvedValue({ createdAt: new Date() });
    expect((await tenantUsage(new Request('http://x'), params)).status).toBe(200);
    expect(mockPlanUsage).toHaveBeenLastCalledWith('o1', 'manager');
  });

  it('a billing read that fails leaves the usage report working, without limits, and is logged', async () => {
    access.mockResolvedValue({ ok: true, userId: 'u1', role: 'MEMBER' });
    db.organization.findUnique.mockResolvedValue({ createdAt: new Date() });
    mockPlanUsage.mockRejectedValueOnce(new Error('billing_accounts missing'));
    const res = await tenantUsage(new Request('http://x'), params);
    expect(res.status).toBe(200);
    expect((await res.json()).limits).toBeNull();
    expect(logger.error).toHaveBeenCalledWith('Plan usage could not be read', 'billing', expect.any(Error), { orgId: 'o1' });
  });

  it('admins read a month with analytics:read and recompute with jobs:write, audited', async () => {
    auth.mockResolvedValue({ ok: false, error: NextResponse.json({}, { status: 403 }) });
    expect((await adminMonth(new NextRequest('http://x/api/admin/usage?month=2026-11'))).status).toBe(403);
    expect(auth).toHaveBeenLastCalledWith('system_admin_portal:analytics:read');
    expect((await adminRecompute(new NextRequest('http://x', { method: 'POST', body: '{"month":"2026-11"}' }))).status).toBe(403);
    expect(auth).toHaveBeenLastCalledWith('system_admin_portal:jobs:write');
    expect(db.usageRollup.upsert).not.toHaveBeenCalled();

    auth.mockResolvedValue({ ok: true, userId: 'admin1' });
    expect((await adminMonth(new NextRequest('http://x/api/admin/usage?month=nope'))).status).toBe(400);
    expect((await adminRecompute(new NextRequest('http://x', { method: 'POST', body: '{"month":"2999-01"}' }))).status).toBe(400);
    db.$queryRaw.mockResolvedValue([{ orgId: 'o1', runs: 1n, stages: 1n, editor: 0n }]);
    const res = await adminRecompute(new NextRequest('http://x', { method: 'POST', body: '{"month":"2026-11","organizationId":"o1"}' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ month: '2026-11', orgs: 1 });
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'USAGE_RECOMPUTED', resourceId: 'o1:2026-11', performedBy: 'admin1' }));
  });
});
