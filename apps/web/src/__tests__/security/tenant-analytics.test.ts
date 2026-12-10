/** @jest-environment node */
import { NextRequest } from 'next/server';

const db = {
  website: { findMany: jest.fn() },
  buildJob: { count: jest.fn(), findMany: jest.fn() },
  contributionEvent: { groupBy: jest.fn() },
  $transaction: jest.fn(),
};

jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ getAuthUserId: jest.fn(), verifyOrgMember: jest.fn() }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { getAuthUserId, verifyOrgMember } from '@/app/api/tenant/auth-utils';
import { GET } from '@/app/api/tenant/[orgId]/analytics/route';

const call = () => GET(new NextRequest('https://example.test/api/tenant/org-1/analytics'), { params: { orgId: 'org-1' } });

function eventGroup(websiteId: string | null, amountCents: number | null, count = 1, withAmount = count) {
  return { websiteId, _sum: { amountCents }, _count: { _all: count, amountCents: withAmount } };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getAuthUserId).mockResolvedValue('user-1');
  (verifyOrgMember as jest.Mock).mockResolvedValue({ role: 'OWNER' });
  db.website.findMany.mockResolvedValue([{ id: 'site-1', name: 'Main site' }]);
  db.buildJob.count.mockResolvedValueOnce(4).mockResolvedValueOnce(3);
  db.buildJob.findMany.mockResolvedValue([]);
  db.contributionEvent.groupBy.mockResolvedValue([]);
  db.$transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
});

it('sums donations and both signs of reversals, preserving unattributed contributions', async () => {
  db.contributionEvent.groupBy
    .mockResolvedValueOnce([eventGroup('site-1', 4500, 2), eventGroup(null, 1000)])
    .mockResolvedValueOnce([eventGroup('site-1', 600), eventGroup(null, null, 1, 0)])
    .mockResolvedValueOnce([eventGroup('site-1', -400)]);
  const response = await call();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toMatchObject({
    totalVisitors: null,
    conversionRate: null,
    totalBuilds: 4,
    completedBuilds: 3,
    successRate: 75,
    fundraising: {
      windowDays: 30,
      totals: { donations: 3, grossCents: 5500, refundedCents: 1000, reversals: 3, missingAmounts: 1 },
      byWebsite: [{ websiteId: 'site-1', websiteName: 'Main site', donations: 2, grossCents: 4500, refundedCents: 1000 }],
      unattributed: { donations: 1, grossCents: 1000, refundedCents: 0, reversals: 1, missingAmounts: 1 },
    },
  });
});

it('scopes each query to the organization and uses a 30-day processor timestamp window', async () => {
  (verifyOrgMember as jest.Mock).mockResolvedValue({ role: 'ADMIN' });
  await call();
  expect(verifyOrgMember).toHaveBeenCalledWith('user-1', 'org-1');
  expect(db.website.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1' } }));
  expect(db.buildJob.count).toHaveBeenCalledWith({ where: { websiteId: { in: ['site-1'] } } });
  const [donations, refunds, negativeRefunds] = db.contributionEvent.groupBy.mock.calls.map(([query]) => query.where);
  const { gte, lte } = donations.OR[0].occurredAt;
  expect(lte.getTime() - gte.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
  for (const where of [donations, refunds, negativeRefunds]) {
    expect(where.organizationId).toBe('org-1');
    expect(where.OR).toEqual([{ occurredAt: { gte, lte } }, { occurredAt: null, receivedAt: { gte, lte } }]);
  }
  expect(donations.kind).toBe('donation');
  expect(refunds.kind.in).toEqual(['refund', 'void', 'chargeback']);
  expect(negativeRefunds.kind).toEqual(refunds.kind);
});

it('keeps build metrics available to members and does not read fundraising for them', async () => {
  (verifyOrgMember as jest.Mock).mockResolvedValue({ role: 'MEMBER' });
  const response = await call();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ fundraising: null, totalBuilds: 4 });
  expect(db.contributionEvent.groupBy).not.toHaveBeenCalled();
});

it('rejects signed-out and other-organization users before reading website or contribution data', async () => {
  jest.mocked(getAuthUserId).mockResolvedValueOnce(null);
  expect((await call()).status).toBe(401);
  (verifyOrgMember as jest.Mock).mockResolvedValue(null);
  expect((await call()).status).toBe(403);
  expect(db.website.findMany).not.toHaveBeenCalled();
  expect(db.contributionEvent.groupBy).not.toHaveBeenCalled();
});

it('distinguishes an empty period from a failed metrics query', async () => {
  const empty = await call();
  expect(empty.status).toBe(200);
  expect(await empty.json()).toMatchObject({
    fundraising: { totals: { donations: 0, reversals: 0 } },
  });

  db.contributionEvent.groupBy.mockRejectedValueOnce(new Error('database down'));
  const failure = await call();
  expect(failure.status).toBe(500);
  expect(await failure.json()).toEqual({ error: 'Could not load analytics. Try again.' });
});
