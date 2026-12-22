/**
 * PW-408: usage metering. One row per org per calendar month (UTC) in
 * `usage_rollups`, computed from the raw rows:
 *
 * - runs: provisioning runs started (distinct `BuildJob.runId`; a job without
 *   one counts as its own run), and buildStages: the pipeline stages they ran.
 * - editorActions: editor AI requests (EDITOR build jobs).
 * - llmCalls and llmCostUsd: `LLMLog` rows and their recorded cost. Cost is
 *   taken from `LLMLog` alone, so editor and pipeline spend is not counted
 *   twice through `BuildJob.costUsd`.
 * - storageBytes: uploaded media (`SiteAsset`) created before the month ended
 *   and still stored.
 * - bandwidthBytes: not measured (null). Vercel does not report it per site.
 *
 * The current month is always measured live. A past month is read from its
 * rollup, which the nightly sweep writes and which is computed on first read
 * if missing. Any month can be recomputed (`rollupMonth`); a recompute counts
 * what the raw rows still show, so builds of a site deleted since then drop
 * out (their build jobs are deleted with the site).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { planUsage, type PlanUsage, type PlanUsageView } from '@/lib/billing/plan-usage';

export interface MonthUsage {
  month: string;
  runs: number;
  buildStages: number;
  editorActions: number;
  llmCalls: number;
  llmCostUsd: number;
  storageBytes: number;
  bandwidthBytes: number | null;
  /** When the figures were counted; for the current month, now. */
  computedAt: string;
}

export interface UsageReport {
  month: string;
  current: MonthUsage;
  /** Past months, newest first, back to the org's first month (at most HISTORY_MONTHS). */
  history: MonthUsage[];
  /** BILL-5: the org's plan beside what it has used; null only if billing could not be read. */
  limits: PlanUsage | null;
}

export const HISTORY_MONTHS = 6;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export const isMonth = (s: unknown): s is string => typeof s === 'string' && MONTH_RE.test(s);
export const monthOf = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/** The month `delta` months from `month` (negative goes back). */
export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return monthOf(new Date(Date.UTC(y, m - 1 + delta, 1)));
}

/** [start, end) of the month, UTC. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split('-').map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

const empty = (month: string, computedAt: Date): MonthUsage => ({
  month,
  runs: 0,
  buildStages: 0,
  editorActions: 0,
  llmCalls: 0,
  llmCostUsd: 0,
  storageBytes: 0,
  bandwidthBytes: null,
  computedAt: computedAt.toISOString(),
});

/** Counts one month from the raw rows, per org (all orgs with any usage, or just `orgIds`). */
export async function measure(month: string, opts: { orgIds?: string[]; now?: Date } = {}): Promise<Map<string, MonthUsage>> {
  const { start, end } = monthRange(month);
  const now = opts.now ?? new Date();
  const out = new Map<string, MonthUsage>();
  const row = (orgId: string) => {
    let u = out.get(orgId);
    if (!u) out.set(orgId, (u = empty(month, now)));
    return u;
  };
  if (opts.orgIds && !opts.orgIds.length) return out;
  const orgFilter = opts.orgIds ? Prisma.sql`AND w."organizationId" IN (${Prisma.join(opts.orgIds)})` : Prisma.empty;

  const builds = await prisma.$queryRaw<Array<{ orgId: string; runs: bigint; stages: bigint; editor: bigint }>>`
    SELECT w."organizationId" AS "orgId",
      COUNT(DISTINCT CASE WHEN b.stage <> 'EDITOR' THEN COALESCE(b."runId", b.id) END)::bigint AS runs,
      COUNT(*) FILTER (WHERE b.stage <> 'EDITOR')::bigint AS stages,
      COUNT(*) FILTER (WHERE b.stage = 'EDITOR')::bigint AS editor
    FROM build_jobs b JOIN websites w ON w.id = b."websiteId"
    WHERE b."createdAt" >= ${start} AND b."createdAt" < ${end} ${orgFilter}
    GROUP BY w."organizationId"`;
  for (const b of builds) Object.assign(row(b.orgId), { runs: Number(b.runs), buildStages: Number(b.stages), editorActions: Number(b.editor) });

  const llm = await prisma.lLMLog.groupBy({
    by: ['organizationId'],
    where: { createdAt: { gte: start, lt: end }, organizationId: opts.orgIds ? { in: opts.orgIds } : { not: null } },
    _count: { _all: true },
    _sum: { costUsd: true },
  });
  for (const l of llm) {
    if (!l.organizationId) continue;
    Object.assign(row(l.organizationId), { llmCalls: l._count._all, llmCostUsd: Number(l._sum.costUsd ?? 0) });
  }

  const assets = await prisma.siteAsset.groupBy({
    by: ['organizationId'],
    where: { createdAt: { lt: end }, ...(opts.orgIds ? { organizationId: { in: opts.orgIds } } : {}) },
    _sum: { sizeBytes: true },
  });
  for (const a of assets) row(a.organizationId).storageBytes = Number(a._sum.sizeBytes ?? 0);

  return out;
}

const toRow = (u: MonthUsage) => ({
  runs: u.runs,
  buildStages: u.buildStages,
  editorActions: u.editorActions,
  llmCalls: u.llmCalls,
  llmCostUsd: new Prisma.Decimal(u.llmCostUsd.toFixed(6)),
  storageBytes: BigInt(u.storageBytes),
  bandwidthBytes: u.bandwidthBytes === null ? null : BigInt(u.bandwidthBytes),
  computedAt: new Date(u.computedAt),
});

type RollupRow = Awaited<ReturnType<typeof prisma.usageRollup.findMany>>[number];
const fromRow = (r: RollupRow): MonthUsage => ({
  month: r.month,
  runs: r.runs,
  buildStages: r.buildStages,
  editorActions: r.editorActions,
  llmCalls: r.llmCalls,
  llmCostUsd: Number(r.llmCostUsd),
  storageBytes: Number(r.storageBytes),
  bandwidthBytes: r.bandwidthBytes === null ? null : Number(r.bandwidthBytes),
  computedAt: r.computedAt.toISOString(),
});

/**
 * Recomputes a month and replaces its rollups: every org that had usage, every
 * org that already had a row (so a recompute can bring a figure down), and
 * every org asked for (so a month without usage is stored, not recounted).
 */
export async function rollupMonth(month: string, opts: { orgIds?: string[]; now?: Date } = {}): Promise<{ month: string; orgs: number }> {
  if (!isMonth(month)) throw new Error(`Not a month: ${month}`);
  const now = opts.now ?? new Date();
  if (month > monthOf(now)) throw new Error('Cannot roll up a future month');
  const measured = await measure(month, opts);
  const existing = await prisma.usageRollup.findMany({
    where: { month, ...(opts.orgIds ? { organizationId: { in: opts.orgIds } } : {}) },
    select: { organizationId: true },
  });
  const named = opts.orgIds ? await prisma.organization.findMany({ where: { id: { in: opts.orgIds } }, select: { id: true } }) : [];
  for (const id of [...existing.map((r) => r.organizationId), ...named.map((o) => o.id)]) if (!measured.has(id)) measured.set(id, empty(month, now));
  for (const [organizationId, u] of measured) {
    const data = toRow(u);
    await prisma.usageRollup.upsert({
      where: { organizationId_month: { organizationId, month } },
      create: { organizationId, month, ...data },
      update: data,
    });
  }
  return { month, orgs: measured.size };
}

/**
 * The org's usage this month (live) and in past months (rollups, computed if missing).
 * `view` says how much of the org's billing the caller sees (lib/billing/plan-usage).
 */
export async function usageReport(orgId: string, now = new Date(), view: PlanUsageView = 'member'): Promise<UsageReport> {
  const month = monthOf(now);
  const current = (await measure(month, { orgIds: [orgId], now })).get(orgId) ?? empty(month, now);

  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { createdAt: true } });
  const first = org ? monthOf(org.createdAt) : month;
  const months: string[] = [];
  for (let i = 1; i <= HISTORY_MONTHS; i++) {
    const m = addMonths(month, -i);
    if (m < first) break;
    months.push(m);
  }
  const stored = months.length ? await prisma.usageRollup.findMany({ where: { organizationId: orgId, month: { in: months } } }) : [];
  const byMonth = new Map(stored.map((r) => [r.month, fromRow(r)]));
  for (const m of months) {
    if (byMonth.has(m)) continue;
    await rollupMonth(m, { orgIds: [orgId], now });
    const r = await prisma.usageRollup.findUnique({ where: { organizationId_month: { organizationId: orgId, month: m } } });
    byMonth.set(m, r ? fromRow(r) : empty(m, now));
  }
  // BILL-5: a billing read that fails leaves the usage page working, without limits.
  const limits = await planUsage(orgId, view).catch((err) => {
    logger.error('Plan usage could not be read', 'billing', err, { orgId });
    return null;
  });
  return { month, current, history: months.map((m) => byMonth.get(m)!), limits };
}

/** All orgs' rollups for a month, biggest LLM spend first (admin). */
export async function monthRollups(month: string) {
  const rows = await prisma.usageRollup.findMany({
    where: { month },
    orderBy: { llmCostUsd: 'desc' },
    take: 500,
    include: { organization: { select: { id: true, name: true } } },
  });
  return rows.map((r) => ({ organization: r.organization, ...fromRow(r) }));
}

/**
 * The nightly sweep, run from the hourly hygiene cron at 03:00 UTC: this
 * month so far, and in the first three days of a month the previous month
 * too, so late rows land in its final figures.
 */
export async function nightlyRollups(opts: { now?: Date } = {}): Promise<Record<string, number>> {
  const now = opts.now ?? new Date();
  if (now.getUTCHours() !== 3) return { skipped: 1 };
  const month = monthOf(now);
  const months = now.getUTCDate() <= 3 ? [addMonths(month, -1), month] : [month];
  let orgs = 0;
  for (const m of months) orgs += (await rollupMonth(m, { now })).orgs;
  // PUSH-7: the platform's usage figures. An org's own page reads this month live, and its
  // history changes here only in a month's first days, so it waits for its poll.
  if (orgs) publishSoon(topics.admin.analytics);
  return { months: months.length, orgs };
}
