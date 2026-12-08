/**
 * @jest-environment node
 *
 * The admin analytics figures (lib/admin-analytics). Usage reported every
 * day's active users and average build time as 0, engagement every trend as
 * 0, and the dashboard's "vs prior 30 days" growth counted deleted users and
 * published websites only, as a change in totals. Now: build time from
 * BuildJob.startedAt/completedAt, signed-in users from User.lastLoginAt,
 * trends from the last 30 days against the 30 before, and null where there
 * is nothing to compare.
 */
const db = {
  user: { findMany: jest.fn(), count: jest.fn() },
  organization: { findMany: jest.fn() },
  website: { findMany: jest.fn(), count: jest.fn() },
  buildJob: { findMany: jest.fn(), count: jest.fn() },
  lLMLog: { findMany: jest.fn() },
  integration: { count: jest.fn() },
  organizationMember: { count: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));

import { analyticsEngagement, analyticsGrowth, analyticsUsage, percentChange, toCsv } from '@/lib/admin-analytics';

const NOW = new Date('2026-12-08T12:00:00');
const daysAgo = (n: number, hour = 10) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - n);
  d.setHours(hour, 0, 0, 0);
  return d;
};

beforeEach(() => jest.clearAllMocks());

describe('percentChange', () => {
  it('is null when the earlier period had nothing, never a made-up 100% or 0%', () => {
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(0, 0)).toBeNull();
    expect(percentChange(3, 2)).toBe(50);
    expect(percentChange(1, 4)).toBe(-75);
  });
});

describe('growth', () => {
  it('compares records created in the last 30 days with the 30 before, without deleted users or organizations', async () => {
    db.user.findMany.mockResolvedValue([{ createdAt: daysAgo(1) }, { createdAt: daysAgo(2) }, { createdAt: daysAgo(3) }, { createdAt: daysAgo(40) }, { createdAt: daysAgo(45) }]);
    db.organization.findMany.mockResolvedValue([{ createdAt: daysAgo(0) }]);
    db.website.findMany.mockResolvedValue([{ createdAt: daysAgo(35) }, { createdAt: daysAgo(36) }]);
    const g = await analyticsGrowth(NOW);
    expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ deletedAt: null }) }));
    expect(db.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ deletedAt: null }) }));
    // Every website, not only published ones (the dashboard total counts them all).
    expect(db.website.findMany.mock.calls[0][0].where).not.toHaveProperty('status');
    expect(g.periods.users).toEqual({ last30: 3, prior30: 2 });
    expect(g.usersGrowth).toBe(50);
    expect(g.organizationsGrowth).toBeNull(); // nothing in the prior 30 days
    expect(g.websitesGrowth).toBe(-100);
    expect(g.metrics).toHaveLength(30);
    expect(g.metrics[29]).toMatchObject({ users: 0, organizations: 1, websites: 0 });
    expect(g.metrics[28]).toMatchObject({ users: 1 });
  });
});

describe('usage', () => {
  it('measures build time and success rate from jobs, and counts sign-ins from lastLoginAt', async () => {
    const at = (d: Date, s: number) => new Date(d.getTime() + s * 1000);
    db.buildJob.findMany.mockResolvedValue([
      { createdAt: daysAgo(0, 9), status: 'COMPLETED', startedAt: daysAgo(0, 9), completedAt: at(daysAgo(0, 9), 60) },
      { createdAt: daysAgo(0, 9), status: 'COMPLETED', startedAt: daysAgo(0, 9), completedAt: at(daysAgo(0, 9), 120) },
      { createdAt: daysAgo(0, 9), status: 'FAILED', startedAt: daysAgo(0, 9), completedAt: null },
      { createdAt: daysAgo(0, 9), status: 'PENDING', startedAt: null, completedAt: null },
    ]);
    db.lLMLog.findMany.mockResolvedValue([{ createdAt: daysAgo(0) }, { createdAt: daysAgo(1) }]);
    db.user.count.mockResolvedValueOnce(2).mockResolvedValueOnce(5).mockResolvedValueOnce(9);

    const u = await analyticsUsage(NOW);
    const today = u.days[u.days.length - 1];
    expect(u.days).toHaveLength(14);
    expect(today).toMatchObject({ buildJobs: 4, modelCalls: 1, averageBuildTime: 90, successRate: 66.7 });
    // A day with no job has no rate or time: null, not 0.
    expect(u.days[0]).toMatchObject({ buildJobs: 0, averageBuildTime: null, successRate: null });
    expect(u.totals).toMatchObject({ buildJobs: 4, modelCalls: 2, averageBuildTime: 90, successRate: 66.7 });
    expect(u.signedIn).toEqual({ last24h: 2, last7d: 5, last30d: 9 });
    expect(db.user.count).toHaveBeenCalledWith({ where: { deletedAt: null, lastLoginAt: { gte: new Date(NOW.getTime() - 86_400_000) } } });
  });
});

describe('engagement', () => {
  it('gives totals and real period-over-period changes, and no change where no creation time is recorded', async () => {
    db.website.count.mockResolvedValueOnce(10).mockResolvedValueOnce(4).mockResolvedValueOnce(2);
    db.integration.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    db.buildJob.count.mockResolvedValueOnce(50).mockResolvedValueOnce(9).mockResolvedValueOnce(12);
    db.organizationMember.count.mockResolvedValue(7);
    const e = await analyticsEngagement(NOW);
    expect(e).toEqual([
      { metric: 'Websites', value: 10, last30: 4, prior30: 2, trend: 100 },
      { metric: 'Active integrations', value: 3, last30: 0, prior30: 0, trend: null },
      { metric: 'Completed builds', value: 50, last30: 9, prior30: 12, trend: -25 },
      { metric: 'Organization memberships', value: 7, last30: null, prior30: null, trend: null },
    ]);
  });
});

describe('toCsv', () => {
  it('quotes every cell, leaves nulls empty and defuses formulas', () => {
    expect(toCsv(['a', 'b'], [['=1+1', null], [-5, 'x"y']])).toBe('"a","b"\r\n"\'=1+1",""\r\n"-5","x""y"\r\n');
  });
});
