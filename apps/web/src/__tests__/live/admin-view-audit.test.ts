/**
 * @jest-environment node
 */
/**
 * LIVE-13: an admin page left open refreshes itself; a view (growth figures,
 * quick stats) is audited once per window, not once per refresh.
 */
const db = { systemAdminAuditLog: { findFirst: jest.fn(), create: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));

import { VIEW_AUDIT_WINDOW_MS, logSystemAdminViewOnce } from '@/lib/audit-log';

const view = { action: 'VIEW_GROWTH_STATS', resourceType: 'Analytics', resourceId: 'growth', performedBy: 'admin1', status: 'success' as const };

beforeEach(() => {
  db.systemAdminAuditLog.findFirst.mockReset();
  db.systemAdminAuditLog.create.mockReset().mockResolvedValue({});
});

it('audits a first look', async () => {
  db.systemAdminAuditLog.findFirst.mockResolvedValue(null);
  await logSystemAdminViewOnce(view);
  expect(db.systemAdminAuditLog.create).toHaveBeenCalledTimes(1);
});

it('does not audit the same look again within the window', async () => {
  db.systemAdminAuditLog.findFirst.mockResolvedValue({ id: 'seen' });
  await logSystemAdminViewOnce(view);
  expect(db.systemAdminAuditLog.create).not.toHaveBeenCalled();
});

it('matches on the person, the action, the resource and the outcome, within the window', async () => {
  db.systemAdminAuditLog.findFirst.mockResolvedValue(null);
  const before = Date.now();
  await logSystemAdminViewOnce(view);
  const where = db.systemAdminAuditLog.findFirst.mock.calls[0][0].where;
  expect(where).toMatchObject({ action: 'VIEW_GROWTH_STATS', resourceId: 'growth', performedBy: 'admin1', status: 'success' });
  const since = (where.performedAt.gte as Date).getTime();
  expect(since).toBeGreaterThanOrEqual(before - VIEW_AUDIT_WINDOW_MS - 50);
  expect(since).toBeLessThanOrEqual(Date.now() - VIEW_AUDIT_WINDOW_MS + 50);
});

it('still audits when the check itself fails', async () => {
  db.systemAdminAuditLog.findFirst.mockRejectedValue(new Error('db busy'));
  await logSystemAdminViewOnce(view);
  expect(db.systemAdminAuditLog.create).toHaveBeenCalledTimes(1);
});
