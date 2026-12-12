/**
 * @jest-environment node
 */
/**
 * LIVE-12: a page left open refreshes itself; a person's view of the same list
 * is audited once per window, not once per refresh.
 */
const db = { serverLog: { findFirst: jest.fn(), create: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/cross-org-auth', () => ({}));
jest.mock('@/lib/ancestry', () => ({}));
jest.mock('@/lib/system-policy', () => ({}));
jest.mock('@/lib/org-policy', () => ({}));
jest.mock('@/lib/request-session', () => ({}));

import { VIEW_AUDIT_WINDOW_MS, writeViewAudit } from '@/app/api/tenant/auth-utils';

const view = { orgId: 'o1', actorUserId: 'u1', action: 'website.submissions.view' as const, extra: { websiteId: 'w1', kind: 'volunteer', page: 1 } };

beforeEach(() => {
  db.serverLog.findFirst.mockReset();
  db.serverLog.create.mockReset().mockResolvedValue({});
});

it('audits a first look', async () => {
  db.serverLog.findFirst.mockResolvedValue(null);
  await writeViewAudit(view);
  expect(db.serverLog.create).toHaveBeenCalledTimes(1);
});

it('does not audit the same look again within the window', async () => {
  db.serverLog.findFirst.mockResolvedValue({ id: 'seen' });
  await writeViewAudit(view);
  expect(db.serverLog.create).not.toHaveBeenCalled();
});

it('matches on the person, the list and the page, within the window, from the server record', async () => {
  db.serverLog.findFirst.mockResolvedValue(null);
  const before = Date.now();
  await writeViewAudit(view);
  const where = db.serverLog.findFirst.mock.calls[0][0].where;
  expect(where.source).toBe('audit');
  expect(where.message).toBe('[audit] website.submissions.view in org o1 by u1');
  expect(where.metadata).toEqual({ path: ['extra'], equals: view.extra });
  expect(where.createdAt.gte.getTime()).toBeGreaterThanOrEqual(before - VIEW_AUDIT_WINDOW_MS);
});

it('still audits when the check fails', async () => {
  db.serverLog.findFirst.mockRejectedValue(new Error('db down'));
  await writeViewAudit(view);
  expect(db.serverLog.create).toHaveBeenCalledTimes(1);
});
