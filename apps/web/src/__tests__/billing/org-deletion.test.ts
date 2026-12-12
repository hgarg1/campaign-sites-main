/**
 * @jest-environment node
 *
 * BILL-19: deleting an organization is refused while other organizations are billed through it,
 * checked under the payer-links lock; a deleted one's subscription ends at the period end.
 */
type Row = Record<string, any>;
const db: Row = {
  organization: { findUnique: jest.fn(), update: jest.fn(async () => ({})) },
  billingAccount: { count: jest.fn(async () => 0) },
  $executeRaw: jest.fn(async () => 1),
};
db.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(db));
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/request-session', () => ({ getRequestUserId: jest.fn(async () => 'admin1') }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn(async () => true) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn(async () => undefined) }));
const closeOrgSubscription = jest.fn(async (_o: string, _w: string) => undefined);
jest.mock('@/lib/billing/lifecycle', () => ({
  ...jest.requireActual('@/lib/billing/lifecycle'),
  closeOrgSubscription: (o: string, w: string) => closeOrgSubscription(o, w),
}));

import { NextRequest } from 'next/server';
import { POST } from '@/app/api/admin/organizations/batch/delete/route';

const del = (orgIds: string[]) =>
  POST(new NextRequest('http://localhost/api/admin/organizations/batch/delete', { method: 'POST', body: JSON.stringify({ orgIds, justification: 'cleanup' }), headers: { 'content-type': 'application/json' } }));

beforeEach(() => {
  jest.clearAllMocks();
  db.organization.findUnique.mockImplementation(async ({ where }: Row) => ({ id: where.id, name: `Org ${where.id}` }));
  db.billingAccount.count.mockImplementation(async ({ where }: Row) => (where.billedByOrgId === 'payer' ? 2 : 0));
});

it('refuses a payer with live orgs billed through it, and deletes the rest, ending their subscriptions', async () => {
  const body = await (await del(['payer', 'o2'])).json();
  expect(body.deleted).toEqual(['o2']);
  expect(body.failed).toEqual([{ orgId: 'payer', reason: 'It pays for 2 other organizations. Stop billing them through this one first (their Billing tab).' }]);
  expect(db.organization.update).toHaveBeenCalledTimes(1);
  expect(db.organization.update).toHaveBeenCalledWith({ where: { id: 'o2' }, data: { deletedAt: expect.any(Date) } });
  expect(closeOrgSubscription).toHaveBeenCalledWith('o2', 'organization deleted');
  expect(closeOrgSubscription).not.toHaveBeenCalledWith('payer', expect.anything());
});

it('counts only live orgs billed through it, under the payer-links lock, in the same transaction as the delete', async () => {
  await del(['o2']);
  expect(db.billingAccount.count).toHaveBeenCalledWith({ where: { billedByOrgId: 'o2', organization: { deletedAt: null } } });
  expect(db.$executeRaw).toHaveBeenCalled();
  expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.billingAccount.count.mock.invocationCallOrder[0]);
  expect(db.billingAccount.count.mock.invocationCallOrder[0]).toBeLessThan(db.organization.update.mock.invocationCallOrder[0]);
});
