/**
 * @jest-environment node
 *
 * The admin organization usage report needs only organizations:read, so it shows an
 * org's billing account (status, dates, price) only to an admin who also holds
 * billing:read. Otherwise support staff could read every org's contract terms.
 */
import { NextRequest } from 'next/server';

const db = { organization: { findUnique: jest.fn(async () => ({ id: 'o1' })) } };
const can = jest.fn();
const usageReport = jest.fn(async (..._a: unknown[]) => ({ limits: null }));
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/require-admin', () => ({ requireAdminForSlug: jest.fn(async () => ({ ok: true, userId: 'admin1' })) }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: (...a: unknown[]) => can(...a) }));
jest.mock('@/lib/usage', () => ({ usageReport: (...a: unknown[]) => usageReport(...a) }));
jest.mock('@/lib/site-monitor', () => ({ monitoringAlerts: jest.fn(), monitoringHealth: jest.fn() }));
jest.mock('@/lib/admin-live', () => ({ getAdminSnapshot: jest.fn(), getPaginatedWebsites: jest.fn(), getPaginatedOrganizations: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/notifications', () => ({ notifyAdmins: jest.fn(), notifyOrgMembers: jest.fn() }));
jest.mock('@/lib/domain-events', () => ({ emitDomainEvent: jest.fn() }));

import { GET } from '@/app/api/admin/[...slug]/route';

const slug = ['organizations', 'o1', 'usage'];
const get = () => GET(new NextRequest('https://web.test/api/admin/organizations/o1/usage'), { params: { slug } });

beforeEach(() => jest.clearAllMocks());

it('shows the billing account to an admin who may read billing', async () => {
  can.mockResolvedValue(true);
  expect((await get()).status).toBe(200);
  expect(can).toHaveBeenCalledWith('admin1', 'system_admin_portal:billing:read');
  expect(usageReport).toHaveBeenCalledWith('o1', expect.any(Date), 'admin');
});

it('shows only the plan, standing and usage to one who may not', async () => {
  can.mockResolvedValue(false);
  expect((await get()).status).toBe(200);
  expect(usageReport).toHaveBeenCalledWith('o1', expect.any(Date), 'member');
});
