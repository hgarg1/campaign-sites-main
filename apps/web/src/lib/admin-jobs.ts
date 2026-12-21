/**
 * PW-211: the admin Jobs page and LLM endpoints, from `BuildJob` and `LLMLog`.
 *
 * Every number here is a query result. Periods are calendar periods in UTC
 * (today from midnight, the week from Monday, the month from the 1st, the year
 * from 1 January). A figure that is not measured is null, never a constant.
 *
 * Prompt and response text can hold a campaign's brief and drafts, so it is
 * shown only to admins with `system_admin_portal:logs:read`. Everyone else
 * with access sees the call's metadata (model, tokens, cost, latency, error).
 */
import { Prisma, type JobStatus } from '@prisma/client';
import { prisma } from '@/lib/database';
import { runOrigin } from '@/lib/admin-live';
import { checkResolved, resolveSystemAdminPermissions } from '@/lib/rbac';

export const LOGS_CLAIM = 'system_admin_portal:logs:read';
const DAY = 24 * 60 * 60 * 1000;

export type CostPeriod = 'day' | 'week' | 'month' | 'year';

/** The start of the current calendar period, in UTC. */
export function periodStart(period: CostPeriod, now = new Date()): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (period === 'year') return new Date(Date.UTC(y, 0, 1));
  if (period === 'month') return new Date(Date.UTC(y, m, 1));
  const today = new Date(Date.UTC(y, m, d));
  if (period === 'day') return today;
  const sinceMonday = (today.getUTCDay() + 6) % 7;
  return new Date(today.getTime() - sinceMonday * DAY);
}

const money = (v: unknown): number => Math.round(Number(v ?? 0) * 1e6) / 1e6;

// ─── Jobs ────────────────────────────────────────────────────────────────────

const JOB_STATUSES: JobStatus[] = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED'];

const JOB_SELECT = {
  id: true,
  websiteId: true,
  stage: true,
  status: true,
  error: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  runId: true,
  input: true,
  costUsd: true,
  attempt: true,
  releaseId: true,
  website: { select: { id: true, name: true, slug: true, organizationId: true } },
} satisfies Prisma.BuildJobSelect;

type JobRow = Prisma.BuildJobGetPayload<{ select: typeof JOB_SELECT }>;

function jobView(job: JobRow) {
  return {
    id: job.id,
    websiteId: job.websiteId,
    stage: job.stage,
    status: job.status,
    error: job.error,
    startedAt: job.startedAt?.toISOString() ?? null,
    completedAt: job.completedAt?.toISOString() ?? null,
    createdAt: job.createdAt.toISOString(),
    runId: job.runId,
    attempt: job.attempt,
    releaseId: job.releaseId,
    costUsd: job.costUsd === null ? null : money(job.costUsd),
    website: { id: job.website.id, name: job.website.name, slug: job.website.slug },
    ...runOrigin(job.input),
  };
}

export interface JobFilters {
  /** A job status, or `active` for pending and running jobs. */
  status?: string | null;
  websiteId?: string | null;
}

function jobWhere(filters: JobFilters): Prisma.BuildJobWhereInput | null {
  const where: Prisma.BuildJobWhereInput = {};
  if (filters.status === 'active') where.status = { in: ['PENDING', 'IN_PROGRESS'] };
  else if (filters.status) {
    if (!JOB_STATUSES.includes(filters.status as JobStatus)) return null;
    where.status = filters.status as JobStatus;
  }
  if (filters.websiteId) where.websiteId = filters.websiteId;
  return where;
}

export async function listJobs(filters: JobFilters, page: number, pageSize: number) {
  const size = Math.min(Math.max(pageSize, 1), 100);
  const where = jobWhere(filters);
  if (!where) return { data: [], pagination: { page, pageSize: size, total: 0 } };
  const [total, rows] = await Promise.all([
    prisma.buildJob.count({ where }),
    prisma.buildJob.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * size, take: size, select: JOB_SELECT }),
  ]);
  return { data: rows.map(jobView), pagination: { page, pageSize: size, total } };
}

export async function canReadLogContent(adminUserId: string): Promise<boolean> {
  return checkResolved(await resolveSystemAdminPermissions(adminUserId), LOGS_CLAIM);
}

/** One job, the other stages of its run, and its model calls. */
export async function jobDetail(id: string, opts: { showContent: boolean }) {
  const job = await prisma.buildJob.findUnique({ where: { id }, select: JOB_SELECT });
  if (!job) return null;
  const [stages, logs] = await Promise.all([
    job.runId
      ? prisma.buildJob.findMany({ where: { runId: job.runId, websiteId: job.websiteId }, orderBy: { createdAt: 'asc' }, select: JOB_SELECT })
      : Promise.resolve([job]),
    prisma.lLMLog.findMany({ where: { buildJobId: job.id }, orderBy: { createdAt: 'asc' }, select: LOG_SELECT }),
  ]);
  return {
    ...jobView(job),
    run: stages.map(jobView),
    llmLogs: logs.map((l) => logView(l, opts.showContent)),
    contentRedacted: !opts.showContent,
  };
}

/**
 * Queue figures. Pending and running are current; completed and failed count
 * stage rows that ended today (UTC); the average is over stages completed today,
 * in minutes, and null when none has.
 */
export async function queueStatus(now = new Date()) {
  const today = periodStart('day', now);
  const [pending, inProgress, completedToday, failedToday, finished] = await Promise.all([
    prisma.buildJob.count({ where: { status: 'PENDING' } }),
    prisma.buildJob.count({ where: { status: 'IN_PROGRESS' } }),
    prisma.buildJob.count({ where: { status: 'COMPLETED', completedAt: { gte: today } } }),
    prisma.buildJob.count({ where: { status: 'FAILED', completedAt: { gte: today } } }),
    prisma.buildJob.findMany({
      where: { status: 'COMPLETED', completedAt: { gte: today }, startedAt: { not: null } },
      select: { startedAt: true, completedAt: true },
    }),
  ]);
  const durations = finished
    .map((j) => (j.completedAt!.getTime() - j.startedAt!.getTime()) / 60_000)
    .filter((m) => Number.isFinite(m) && m >= 0);
  const averageCompletionTime = durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10 : null;
  return { pending, inProgress, completedToday, failedToday, averageCompletionTime, since: today.toISOString() };
}

// ─── LLM calls ───────────────────────────────────────────────────────────────

const LOG_SELECT = {
  id: true,
  buildJobId: true,
  stage: true,
  provider: true,
  model: true,
  prompt: true,
  response: true,
  tokenCount: true,
  inputTokens: true,
  outputTokens: true,
  costUsd: true,
  latency: true,
  error: true,
  createdAt: true,
  redactedAt: true,
} satisfies Prisma.LLMLogSelect;

type LogRow = Prisma.LLMLogGetPayload<{ select: typeof LOG_SELECT }>;

function logView(l: LogRow, showContent: boolean) {
  const content = showContent && !l.redactedAt;
  return {
    id: l.id,
    buildJobId: l.buildJobId,
    stage: l.stage,
    provider: l.provider,
    model: l.model,
    prompt: content ? l.prompt : null,
    response: content ? l.response : null,
    /** Why the text is missing: the viewer lacks the logs permission, or retention removed it. */
    redacted: l.redactedAt ? ('retention' as const) : showContent ? null : ('permission' as const),
    tokenCount: l.tokenCount,
    inputTokens: l.inputTokens,
    outputTokens: l.outputTokens,
    costUsd: l.costUsd === null ? null : money(l.costUsd),
    latency: l.latency,
    error: l.error,
    createdAt: l.createdAt.toISOString(),
  };
}

/** A website's model calls, newest first. */
export async function websiteLlmLogs(websiteId: string, opts: { showContent: boolean; take?: number }) {
  const logs = await prisma.lLMLog.findMany({
    where: { buildJob: { websiteId } },
    orderBy: { createdAt: 'desc' },
    take: Math.min(opts.take ?? 200, 500),
    // Without the logs permission the text is never sent, so it is not read either (it can be large).
    select: opts.showContent ? LOG_SELECT : { ...LOG_SELECT, prompt: false, response: false },
  });
  return { data: (logs as LogRow[]).map((l) => logView(l, opts.showContent)), contentRedacted: !opts.showContent };
}

/**
 * Calls per model over the last `days` days: count, tokens, cost, mean latency,
 * errors. A model whose latest call failed shows as `error`, with that error.
 */
export async function providerStats(days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * DAY);
  const where = { createdAt: { gte: since } };
  const [groups, failures] = await Promise.all([
    prisma.lLMLog.groupBy({
      by: ['provider', 'model'],
      where,
      _count: { _all: true },
      _sum: { tokenCount: true, costUsd: true },
      _avg: { latency: true },
    }),
    prisma.lLMLog.groupBy({ by: ['provider', 'model'], where: { ...where, error: { not: null } }, _count: { _all: true } }),
  ]);
  const failed = new Map(failures.map((f) => [`${f.provider}|${f.model}`, f._count._all]));
  const rows = await Promise.all(
    groups.map(async (g) => {
      const latest = await prisma.lLMLog.findFirst({
        where: { ...where, provider: g.provider, model: g.model },
        orderBy: { createdAt: 'desc' },
        select: { error: true, createdAt: true },
      });
      return {
        provider: g.provider,
        model: g.model,
        status: latest?.error ? ('error' as const) : ('active' as const),
        totalCalls: g._count._all,
        failedCalls: failed.get(`${g.provider}|${g.model}`) ?? 0,
        totalTokens: g._sum.tokenCount ?? 0,
        totalCost: money(g._sum.costUsd),
        averageLatency: g._avg.latency === null ? null : Math.round(g._avg.latency),
        lastCallAt: latest?.createdAt.toISOString() ?? null,
        lastError: latest?.error ?? null,
      };
    }),
  );
  rows.sort((a, b) => b.totalCalls - a.totalCalls);
  return { data: rows, days, since: since.toISOString() };
}

export async function spendSince(since: Date): Promise<number> {
  const r = await prisma.lLMLog.aggregate({ where: { createdAt: { gte: since } }, _sum: { costUsd: true } });
  return money(r._sum.costUsd);
}

async function spendByProvider(since: Date) {
  const rows = await prisma.lLMLog.groupBy({ by: ['provider'], where: { createdAt: { gte: since } }, _sum: { costUsd: true } });
  return rows.map((r) => ({ provider: r.provider, cost: money(r._sum.costUsd) })).sort((a, b) => b.cost - a.cost);
}

async function spendByOrganization(since: Date, take = 20) {
  const rows = await prisma.lLMLog.groupBy({
    by: ['organizationId'],
    where: { createdAt: { gte: since }, organizationId: { not: null } },
    _sum: { costUsd: true },
  });
  const top = rows
    .map((r) => ({ organizationId: r.organizationId as string, cost: money(r._sum.costUsd) }))
    .sort((a, b) => b.cost - a.cost)
    .slice(0, take);
  const orgs = top.length
    ? await prisma.organization.findMany({ where: { id: { in: top.map((t) => t.organizationId) } }, select: { id: true, name: true } })
    : [];
  const names = new Map(orgs.map((o) => [o.id, o.name]));
  return top.map((t) => ({ ...t, organizationName: names.get(t.organizationId) ?? 'Deleted organization' }));
}

async function spendByWebsite(since: Date, take = 20) {
  const rows = await prisma.$queryRaw<Array<{ websiteId: string; name: string | null; cost: Prisma.Decimal | number | null }>>(Prisma.sql`
    SELECT bj."websiteId" AS "websiteId", w.name AS name, SUM(l."costUsd") AS cost
    FROM llm_logs l
    JOIN build_jobs bj ON bj.id = l."buildJobId"
    LEFT JOIN websites w ON w.id = bj."websiteId"
    WHERE l."createdAt" >= ${since} AND l."costUsd" IS NOT NULL
    GROUP BY bj."websiteId", w.name
    ORDER BY cost DESC
    LIMIT ${take}`);
  return rows.map((r) => ({ websiteId: r.websiteId, websiteName: r.name ?? 'Deleted website', cost: money(r.cost) }));
}

/** Model spend for the Jobs page: each calendar period, and this month by provider and by organization. */
export async function llmCosts(now = new Date()) {
  const month = periodStart('month', now);
  const [today, week, monthTotal, year, byProvider, byOrganization] = await Promise.all([
    spendSince(periodStart('day', now)),
    spendSince(periodStart('week', now)),
    spendSince(month),
    spendSince(periodStart('year', now)),
    spendByProvider(month),
    spendByOrganization(month),
  ]);
  return { today, week, month: monthTotal, year, byProvider, byOrganization, breakdownSince: month.toISOString() };
}

/**
 * The analytics cost view for one period. Only model spend is recorded, so
 * that is the total; infrastructure is not measured and is null. Spend is not
 * attributed to users, so `byUser` is empty.
 */
export async function costBreakdown(period: CostPeriod, now = new Date()) {
  const since = periodStart(period, now);
  const [totalCost, byOrganization, byWebsite, byProvider] = await Promise.all([
    spendSince(since),
    spendByOrganization(since, 50),
    spendByWebsite(since, 50),
    spendByProvider(since),
  ]);
  return { totalCost, period, since: since.toISOString(), byOrganization, byUser: [], byWebsite, byProvider, infrastructure: null };
}
