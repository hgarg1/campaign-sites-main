/**
 * @jest-environment node
 *
 * The governance settings endpoint wrote any system_config key it was sent, so
 * governance:write could set billing.defaultPlan (every new org on Enterprise) or
 * provisioning.limits. It now writes only governance settings, audited, and reads
 * only those.
 */
import { NextRequest } from 'next/server';

const db = {
  systemConfig: { findMany: jest.fn(), upsert: jest.fn() },
};
const audit = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/require-admin', () => ({ requireAdminForSlug: jest.fn(async () => ({ ok: true, userId: 'admin1' })) }));
jest.mock('@/lib/site-monitor', () => ({ monitoringAlerts: jest.fn(), monitoringHealth: jest.fn() }));
jest.mock('@/lib/admin-live', () => ({ getAdminSnapshot: jest.fn(), getPaginatedWebsites: jest.fn(), getPaginatedOrganizations: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => audit(...a) }));
jest.mock('@/lib/notifications', () => ({ notifyAdmins: jest.fn(), notifyOrgMembers: jest.fn() }));
jest.mock('@/lib/domain-events', () => ({ emitDomainEvent: jest.fn() }));

import { GET, PATCH } from '@/app/api/admin/[...slug]/route';

const slug = ['governance', 'config'];
const patch = (body: unknown) =>
  PATCH(
    new NextRequest('https://web.test/api/admin/governance/config', { method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    { params: { slug } },
  );

beforeEach(() => jest.clearAllMocks());

describe('governance settings', () => {
  it('writes the settings the governance page sends, and audits them', async () => {
    const res = await patch({ maxCoParentsPerOrg: 2, proposalDefaultTtlDays: 7 });
    expect(res.status).toBe(200);
    expect(db.systemConfig.upsert).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'GOVERNANCE_CONFIG_UPDATED', changes: { maxCoParentsPerOrg: 2, proposalDefaultTtlDays: 7 }, performedBy: 'admin1' }));
  });

  it.each([[{ 'billing.defaultPlan': 'enterprise' }], [{ 'provisioning.limits': '{}' }], [{ maxCoParentsPerOrg: 2, 'billing.enforce': 'true' }]])(
    'refuses anything that is not a governance setting: %j',
    async (body) => {
      const res = await patch(body);
      expect(res.status).toBe(400);
      expect(db.systemConfig.upsert).not.toHaveBeenCalled();
    },
  );

  it('refuses values that are not short strings or numbers', async () => {
    expect((await patch({ maxCoParentsPerOrg: { a: 1 } })).status).toBe(400);
    expect((await patch({ tieUnresolvedOutcome: 'x'.repeat(101) })).status).toBe(400);
    expect(db.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('reads only governance settings, not billing or provisioning ones', async () => {
    db.systemConfig.findMany.mockResolvedValue([{ key: 'maxCoParentsPerOrg', value: 2 }]);
    const res = await GET(new NextRequest('https://web.test/api/admin/governance/config'), { params: { slug } });
    expect(await res.json()).toEqual({ data: { maxCoParentsPerOrg: '2' } });
    const keys = db.systemConfig.findMany.mock.calls[0][0].where.key.in as string[];
    expect(keys).toContain('maxCoParentsPerOrg');
    expect(keys.some((k) => k.startsWith('billing.') || k.startsWith('provisioning.'))).toBe(false);
  });
});
