/**
 * The admin analytics figures, from rows only. Where a figure is not recorded
 * it is null, never 0 or a guess:
 *  - growth: records created in the last 30 days against the 30 days before
 *    (the dashboard's "vs prior 30 days"), counting what exists now (no
 *    deleted users or organizations);
 *  - usage: per day, build jobs, their success rate and measured duration,
 *    and model calls; signed-in users come from User.lastLoginAt, which keeps
 *    only the latest sign-in, so they are counted over windows ending now,
 *    not per past day;
 *  - engagement: totals, and new in the last 30 days against the 30 before
 *    where the table records a creation time.
 */
import { prisma } from '@/lib/database';

const DAY_MS = 86_400_000;

/** Percent change from `prior` to `current`; null when there is nothing to compare with. */
export function percentChange(current: number, prior: number): number | null {
  if (prior === 0) return null;
  return Math.round(((current - prior) / prior) * 1000) / 10;
}

/** Midnight (server time) `daysAgo` days before `now`. */
function dayStart(now: Date, daysAgo: number): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d;
}

const isoDay = (d: Date) => d.toISOString().split('T')[0];

function buckets<T>(now: Date, days: number, rows: T[], at: (row: T) => Date | null) {
  return Array.from({ length: days }, (_, i) => {
    const start = dayStart(now, days - 1 - i);
    const end = dayStart(now, days - 2 - i);
    return { date: isoDay(start), rows: rows.filter((r) => { const t = at(r); return t !== null && t >= start && t < end; }) };
  });
}

export interface GrowthFigures {
  usersGrowth: number | null;
  organizationsGrowth: number | null;
  websitesGrowth: number | null;
  /** New records in the last 30 days, and in the 30 days before. */
  periods: Record<'users' | 'organizations' | 'websites', { last30: number; prior30: number }>;
  metrics: { date: string; users: number; organizations: number; websites: number }[];
}

export async function analyticsGrowth(now = new Date()): Promise<GrowthFigures> {
  const last30 = new Date(now.getTime() - 30 * DAY_MS);
  const prior30 = new Date(now.getTime() - 60 * DAY_MS);
  const [users, orgs, sites] = await Promise.all([
    prisma.user.findMany({ where: { createdAt: { gte: prior30 }, deletedAt: null }, select: { createdAt: true } }),
    prisma.organization.findMany({ where: { createdAt: { gte: prior30 }, deletedAt: null }, select: { createdAt: true } }),
    prisma.website.findMany({ where: { createdAt: { gte: prior30 } }, select: { createdAt: true } }),
  ]);
  const split = (rows: { createdAt: Date }[]) => ({
    last30: rows.filter((r) => r.createdAt >= last30).length,
    prior30: rows.filter((r) => r.createdAt < last30).length,
  });
  const periods = { users: split(users), organizations: split(orgs), websites: split(sites) };
  const byDay = (rows: { createdAt: Date }[]) => buckets(now, 30, rows, (r) => r.createdAt);
  const [u, o, w] = [byDay(users), byDay(orgs), byDay(sites)];
  return {
    usersGrowth: percentChange(periods.users.last30, periods.users.prior30),
    organizationsGrowth: percentChange(periods.organizations.last30, periods.organizations.prior30),
    websitesGrowth: percentChange(periods.websites.last30, periods.websites.prior30),
    periods,
    metrics: u.map((b, i) => ({ date: b.date, users: b.rows.length, organizations: o[i].rows.length, websites: w[i].rows.length })),
  };
}

export interface UsageDay {
  date: string;
  /** Model calls recorded in LLMLog. */
  modelCalls: number;
  buildJobs: number;
  /** Mean startedAt→completedAt of jobs that completed that day, in seconds; null when none did. */
  averageBuildTime: number | null;
  /** Share of that day's finished jobs (completed or failed) that completed; null when none finished. */
  successRate: number | null;
}

export interface UsageFigures {
  days: UsageDay[];
  /** The same over the whole window. */
  totals: Omit<UsageDay, 'date'>;
  /** Users (not deleted) whose latest sign-in falls in each window ending now. */
  signedIn: { last24h: number; last7d: number; last30d: number };
}

const rate = (jobs: { status: string }[]) => {
  const finished = jobs.filter((j) => j.status === 'COMPLETED' || j.status === 'FAILED');
  return finished.length ? Math.round((finished.filter((j) => j.status === 'COMPLETED').length / finished.length) * 1000) / 10 : null;
};

const avgSeconds = (jobs: { startedAt: Date | null; completedAt: Date | null }[]) => {
  const ms = jobs.filter((j) => j.startedAt && j.completedAt).map((j) => j.completedAt!.getTime() - j.startedAt!.getTime()).filter((d) => d >= 0);
  return ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length / 100) / 10 : null;
};

export async function analyticsUsage(now = new Date(), days = 14): Promise<UsageFigures> {
  const since = dayStart(now, days - 1);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const [jobs, calls, last24h, last7d, last30d] = await Promise.all([
    prisma.buildJob.findMany({
      where: { OR: [{ createdAt: { gte: since } }, { completedAt: { gte: since } }] },
      select: { createdAt: true, status: true, startedAt: true, completedAt: true },
    }),
    prisma.lLMLog.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.user.count({ where: { deletedAt: null, lastLoginAt: { gte: ago(DAY_MS) } } }),
    prisma.user.count({ where: { deletedAt: null, lastLoginAt: { gte: ago(7 * DAY_MS) } } }),
    prisma.user.count({ where: { deletedAt: null, lastLoginAt: { gte: ago(30 * DAY_MS) } } }),
  ]);
  const created = buckets(now, days, jobs, (j) => j.createdAt);
  const completed = buckets(now, days, jobs.filter((j) => j.status === 'COMPLETED'), (j) => j.completedAt);
  const callDays = buckets(now, days, calls, (c) => c.createdAt);
  const inWindow = jobs.filter((j) => j.createdAt >= since);
  const completedInWindow = jobs.filter((j) => j.status === 'COMPLETED' && j.completedAt && j.completedAt >= since);
  return {
    days: created.map((b, i) => ({
      date: b.date,
      modelCalls: callDays[i].rows.length,
      buildJobs: b.rows.length,
      averageBuildTime: avgSeconds(completed[i].rows),
      successRate: rate(b.rows),
    })),
    totals: {
      modelCalls: calls.length,
      buildJobs: inWindow.length,
      averageBuildTime: avgSeconds(completedInWindow),
      successRate: rate(inWindow),
    },
    signedIn: { last24h, last7d, last30d },
  };
}

export interface EngagementFigure {
  metric: string;
  /** Total now. */
  value: number;
  /** New in the last 30 days and the 30 before; null where the table records no creation time. */
  last30: number | null;
  prior30: number | null;
  trend: number | null;
}

export async function analyticsEngagement(now = new Date()): Promise<EngagementFigure[]> {
  const last30 = new Date(now.getTime() - 30 * DAY_MS);
  const prior30 = new Date(now.getTime() - 60 * DAY_MS);
  const recent = { gte: last30 };
  const before = { gte: prior30, lt: last30 };
  const [sites, sitesNew, sitesPrior, integrations, integrationsNew, integrationsPrior, builds, buildsNew, buildsPrior, members] =
    await Promise.all([
      prisma.website.count(),
      prisma.website.count({ where: { createdAt: recent } }),
      prisma.website.count({ where: { createdAt: before } }),
      prisma.integration.count({ where: { isActive: true } }),
      prisma.integration.count({ where: { isActive: true, createdAt: recent } }),
      prisma.integration.count({ where: { isActive: true, createdAt: before } }),
      prisma.buildJob.count({ where: { status: 'COMPLETED' } }),
      prisma.buildJob.count({ where: { status: 'COMPLETED', completedAt: recent } }),
      prisma.buildJob.count({ where: { status: 'COMPLETED', completedAt: before } }),
      prisma.organizationMember.count(),
    ]);
  const row = (metric: string, value: number, n: number | null, p: number | null): EngagementFigure => ({
    metric,
    value,
    last30: n,
    prior30: p,
    trend: n === null || p === null ? null : percentChange(n, p),
  });
  return [
    row('Websites', sites, sitesNew, sitesPrior),
    row('Active integrations', integrations, integrationsNew, integrationsPrior),
    row('Completed builds', builds, buildsNew, buildsPrior),
    // Memberships record no join date, so there is nothing to compare.
    row('Organization memberships', members, null, null),
  ];
}

/** Rows as CSV, quoting every cell and neutralising spreadsheet formulas. */
export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    const s = v === null ? '' : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) && typeof v === 'string' ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
