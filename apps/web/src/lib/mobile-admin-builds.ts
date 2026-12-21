/**
 * MOB-36: Builds in the admin workspace: websites' build runs, read as the
 * web's Build Jobs page reads them (lib/admin-jobs), shaped for the phone. A
 * run is one build of a website: admission (lib/build-admission) writes a
 * stage row each for BUILDER to DEPLOYMENT at once, sharing a runId. Section
 * editor actions (EDITOR rows, no run) aren't builds.
 *
 * Read only, and without the model calls' prompts and responses (a campaign's
 * brief and drafts): those stay on the web, behind its logs permission. A
 * rebuild is started from the website (MOB-33).
 */
import type { BuildStage, JobStatus, Prisma } from '@prisma/client';
import type {
  MobileAdminBuildRun,
  MobileAdminBuildRunDetail,
  MobileAdminBuildQueue,
  MobileAdminBuildRunList,
  MobileAdminBuildShow,
  MobileAdminBuildStageStatus,
} from '@campaignsites/api-types';
import { prisma } from './database';
import { periodStart, spendSince } from './admin-jobs';
import { runOrigin } from './admin-live';
import { runOutcome, STAGE_NAMES, STAGE_WORDS } from './run-words';

/** The phone shows the newest 25 and leaves older ones to the web. */
export const RUNS_SHOWN = 25;

/** A run's id, as admission makes them; anything else is no run. */
export const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const SHOWS: MobileAdminBuildShow[] = ['all', 'failed', 'running'];

/** The web shows the platform's model spend with this claim (/api/admin/llm/costs), not the jobs one. */
export const SPEND_CLAIM = 'system_admin_portal:analytics:read';

/** The stages in the order a run goes through them. */
const ORDER: BuildStage[] = ['BUILDER', 'AUDITOR_1', 'CICD_BUILDER', 'AUDITOR_2', 'DEPLOYMENT'];
const IN_RUN = { not: 'EDITOR' as const };

const STATUS: Record<JobStatus, MobileAdminBuildStageStatus> = {
  PENDING: 'waiting',
  IN_PROGRESS: 'running',
  COMPLETED: 'done',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
};

/** A stage's error is a model's or a tool's text: long ones are cut, the start says what went wrong. */
const MAX_ERROR = 2000;
const clip = (s: string | null) => (s && s.length > MAX_ERROR ? `${s.slice(0, MAX_ERROR - 1)}…` : s);

const money = (v: unknown): number => Math.round(Number(v ?? 0) * 1e6) / 1e6;

const ROW = {
  id: true,
  runId: true,
  stage: true,
  status: true,
  error: true,
  input: true,
  attempt: true,
  costUsd: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  website: { select: { id: true, name: true, organization: { select: { id: true, name: true } } } },
} satisfies Prisma.BuildJobSelect;

type Row = Prisma.BuildJobGetPayload<{ select: typeof ROW }>;

const byStage = (a: Row, b: Row) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage) || a.createdAt.getTime() - b.createdAt.getTime();

/** A run, from its stage rows (at least one). */
function runView(runId: string, rows: Row[]): MobileAdminBuildRun {
  const stages = [...rows].sort(byStage);
  const first = stages[0];
  const outcome = runOutcome(stages.map((s) => s.status));
  const failed = stages.find((s) => s.status === 'FAILED') ?? null;
  const finished =
    outcome === 'running' ? null : stages.reduce<Date | null>((a, s) => (s.completedAt && (!a || s.completedAt > a) ? s.completedAt : a), null);
  const started = stages.reduce((a, s) => (s.createdAt < a ? s.createdAt : a), first.createdAt);
  return {
    id: runId,
    website: { id: first.website.id, name: first.website.name },
    organization: first.website.organization,
    outcome,
    failedStage: failed ? (STAGE_WORDS[failed.stage] ?? 'building') : null,
    startedAt: started.toISOString(),
    finishedAt: finished?.toISOString() ?? null,
    source: runOrigin(first.input).source,
  };
}

/**
 * The newest runs to show: every run, or those with a failed stage, or those
 * still to finish. Prisma applies `distinct` in memory (its `take` is then no
 * LIMIT), so it is used only where the rows are few: admission writes one
 * BUILDER row per run, and a run seldom has two failed stages.
 */
async function latestRunIds(show: MobileAdminBuildShow): Promise<string[]> {
  const order = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
  if (show === 'running') {
    const rows = await prisma.buildJob.findMany({
      where: { status: { in: ['PENDING', 'IN_PROGRESS'] }, stage: IN_RUN, runId: { not: null } },
      orderBy: order,
      distinct: ['runId'],
      select: { runId: true },
    });
    return rows.map((r) => r.runId!).slice(0, RUNS_SHOWN + 1);
  }
  const rows = await prisma.buildJob.findMany({
    where: show === 'failed' ? { status: 'FAILED', stage: IN_RUN, runId: { not: null } } : { stage: 'BUILDER', runId: { not: null } },
    orderBy: order,
    take: (RUNS_SHOWN + 1) * (show === 'failed' ? 2 : 1),
    select: { runId: true },
  });
  return [...new Set(rows.map((r) => r.runId!))].slice(0, RUNS_SHOWN + 1);
}

/**
 * The queue in builds, not stage rows (a run has five): those building now,
 * those built and failed today (UTC), and how long a build took on average
 * today, from its first stage's start to its publishing.
 */
export async function buildQueue(now = new Date()): Promise<MobileAdminBuildQueue> {
  const today = periodStart('day', now);
  const [open, published, failed] = await Promise.all([
    prisma.buildJob.findMany({
      where: { status: { in: ['PENDING', 'IN_PROGRESS'] }, stage: IN_RUN, runId: { not: null } },
      distinct: ['runId'],
      select: { runId: true },
    }),
    prisma.buildJob.findMany({
      where: { stage: 'DEPLOYMENT', status: 'COMPLETED', completedAt: { gte: today }, runId: { not: null } },
      select: { runId: true, completedAt: true },
    }),
    prisma.buildJob.findMany({
      where: { status: 'FAILED', stage: IN_RUN, completedAt: { gte: today }, runId: { not: null } },
      select: { runId: true },
    }),
  ]);
  const starts = published.length
    ? await prisma.buildJob.findMany({ where: { runId: { in: published.map((p) => p.runId!) }, stage: 'BUILDER' }, select: { runId: true, createdAt: true } })
    : [];
  const startOf = new Map(starts.map((s) => [s.runId!, s.createdAt]));
  const minutes = published
    .map((p) => (startOf.has(p.runId!) ? (p.completedAt!.getTime() - startOf.get(p.runId!)!.getTime()) / 60_000 : NaN))
    .filter((m) => Number.isFinite(m) && m >= 0);
  return {
    building: open.length,
    builtToday: new Set(published.map((p) => p.runId)).size,
    failedToday: new Set(failed.map((f) => f.runId)).size,
    averageMinutes: minutes.length ? Math.round((minutes.reduce((a, m) => a + m, 0) / minutes.length) * 10) / 10 : null,
  };
}

/**
 * The latest runs (newest first) and the queue; and the platform's model
 * spend today and this month, only for a role the web shows it to (its
 * analytics claim: the Jobs page reads it from /api/admin/llm/costs).
 */
export async function buildRunList(show: MobileAdminBuildShow, opts: { spend: boolean }, now = new Date()): Promise<MobileAdminBuildRunList> {
  const [ids, queue, spend] = await Promise.all([
    latestRunIds(show),
    buildQueue(now),
    opts.spend
      ? Promise.all([spendSince(periodStart('day', now)), spendSince(periodStart('month', now))]).then(([today, month]) => ({ today, month }))
      : Promise.resolve(null),
  ]);
  const shown = ids.slice(0, RUNS_SHOWN);
  const rows = shown.length ? await prisma.buildJob.findMany({ where: { runId: { in: shown }, stage: IN_RUN }, select: ROW }) : [];
  const byRun = new Map<string, Row[]>();
  for (const r of rows) byRun.set(r.runId!, [...(byRun.get(r.runId!) ?? []), r]);
  const runs = shown
    .filter((id) => byRun.has(id))
    .map((id) => runView(id, byRun.get(id)!))
    // A run found by one failed (or unfinished) row is shown under that only when it is one as a whole.
    .filter((run) => show === 'all' || run.outcome === (show === 'failed' ? 'failed' : 'running'))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { show, runs, more: ids.length > RUNS_SHOWN, queue, spend };
}

/** One run with its stages in order, each with its model calls counted (their text stays on the web). */
export async function buildRunDetail(runId: string): Promise<MobileAdminBuildRunDetail | null> {
  const rows = await prisma.buildJob.findMany({ where: { runId, stage: IN_RUN }, select: ROW });
  if (rows.length === 0) return null;
  const stages = [...rows].sort(byStage);
  const ids = stages.map((s) => s.id);
  const [calls, failedCalls] = await Promise.all([
    prisma.lLMLog.groupBy({ by: ['buildJobId'], where: { buildJobId: { in: ids } }, _count: { _all: true } }),
    prisma.lLMLog.groupBy({ by: ['buildJobId'], where: { buildJobId: { in: ids }, error: { not: null } }, _count: { _all: true } }),
  ]);
  const count = (groups: typeof calls, id: string) => groups.find((g) => g.buildJobId === id)?._count._all ?? 0;
  // Who started it is said only for an admin's run, and by name: a campaign's
  // own run is its campaign's, and the web's jobs claim shows no one's email.
  const origin = runOrigin(stages[0].input);
  const byAdmin = origin.source === 'admin' && origin.startedBy !== null;
  const admin = byAdmin ? await prisma.user.findUnique({ where: { id: origin.startedBy! }, select: { name: true } }) : null;
  const costs = stages.filter((s) => s.costUsd !== null);
  return {
    ...runView(runId, stages),
    stages: stages.map((s) => ({
      name: STAGE_NAMES[s.stage] ?? s.stage,
      status: STATUS[s.status],
      startedAt: s.startedAt?.toISOString() ?? null,
      completedAt: s.completedAt?.toISOString() ?? null,
      error: clip(s.error),
      attempt: s.attempt,
      costUsd: s.costUsd === null ? null : money(s.costUsd),
      modelCalls: count(calls, s.id),
      failedModelCalls: count(failedCalls, s.id),
    })),
    costUsd: costs.length ? money(costs.reduce((a, s) => a + Number(s.costUsd), 0)) : null,
    startedBy: byAdmin ? (admin ? admin.name || 'A platform admin' : 'A former admin') : null,
    justification: origin.source === 'admin' ? origin.justification : null,
  };
}
