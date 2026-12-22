/**
 * PW-210: a site's provisioning runs as the UI shows them, and cancelling one.
 *
 * A run is the set of BuildJob rows (one per stage) admission created for it.
 * Cancelling frees the site's run slot first, with a conditional update on
 * `activeRunId`, then marks the unfinished stages CANCELLED and cancels the
 * workflow run. The run's steps check that they still own the site before
 * they build or publish, so a step already in flight when the cancel lands
 * cannot put its release live; the live release is never touched.
 */
import type { BuildStage, JobStatus } from '@prisma/client';
import { getRun } from 'workflow/api';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { auditWarnings, type AuditWarning } from '@/lib/audit-warnings';
import { STAGES } from '@/workflows/provision-site-steps';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { buildTopics } from '@/lib/live-tracked';

export const STAGE_LABELS: Record<BuildStage, string> = {
  BUILDER: 'Read the brief',
  AUDITOR_1: 'Audit the content',
  CICD_BUILDER: 'Build the release',
  AUDITOR_2: 'Verify the preview',
  DEPLOYMENT: 'Publish',
  EDITOR: 'Editor AI action',
};

const RESERVATION_PREFIX = 'pending:';
const UNFINISHED: JobStatus[] = ['PENDING', 'IN_PROGRESS'];

export interface RunStage {
  stage: BuildStage;
  label: string;
  status: JobStatus;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  error: string | null;
}

export interface RunProgress {
  runId: string | null;
  /** True while this run holds the site's slot. */
  active: boolean;
  source: string | null;
  createdAt: string;
  costUsd: number;
  stages: RunStage[];
  /** PW-223: what the audit warned about, for the owner to check; empty when nothing. */
  warnings: AuditWarning[];
}

type JobRow = {
  id: string;
  stage: BuildStage;
  status: JobStatus;
  runId: string | null;
  input: unknown;
  error: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  costUsd: unknown;
  output: unknown;
};

function source(input: unknown): string | null {
  const v = input && typeof input === 'object' ? (input as Record<string, unknown>).source : null;
  return typeof v === 'string' ? v : null;
}

/** The site's latest run, stages in pipeline order, or null when it has never run. */
export async function latestRun(websiteId: string): Promise<RunProgress | null> {
  const [site, builder] = await Promise.all([
    prisma.website.findUnique({ where: { id: websiteId }, select: { activeRunId: true } }),
    prisma.buildJob.findFirst({
      where: { websiteId, stage: 'BUILDER' },
      orderBy: { createdAt: 'desc' },
      select: { runId: true, createdAt: true },
    }),
  ]);
  if (!builder) return null;

  // Admission creates a run's rows in one transaction; until the run id is
  // recorded they are found by that moment instead.
  const rows = (await prisma.buildJob.findMany({
    where: builder.runId ? { websiteId, runId: builder.runId } : { websiteId, runId: null, stage: { not: 'EDITOR' }, createdAt: { gte: builder.createdAt } },
    select: {
      id: true,
      stage: true,
      status: true,
      runId: true,
      input: true,
      error: true,
      startedAt: true,
      completedAt: true,
      createdAt: true,
      costUsd: true,
      output: true,
    },
  })) as JobRow[];

  const byStage = new Map(rows.map((r) => [r.stage, r]));
  const stages = STAGES.flatMap((stage): RunStage[] => {
    const r = byStage.get(stage);
    if (!r) return [];
    return [
      {
        stage,
        label: STAGE_LABELS[stage],
        status: r.status,
        startedAt: r.startedAt?.toISOString() ?? null,
        completedAt: r.completedAt?.toISOString() ?? null,
        durationMs: r.startedAt && r.completedAt ? r.completedAt.getTime() - r.startedAt.getTime() : null,
        error: r.error,
      },
    ];
  });
  const active = builder.runId
    ? site?.activeRunId === builder.runId
    : Boolean(site?.activeRunId?.startsWith(RESERVATION_PREFIX));

  const audit = byStage.get('AUDITOR_1');
  const pages = audit?.output
    ? (await prisma.page.findMany({ where: { websiteId }, select: { path: true, title: true } })).map((p) => ({ slug: p.path.replace(/^\/+|\/+$/g, ''), title: p.title }))
    : [];

  return {
    runId: builder.runId,
    active,
    source: source(rows[0]?.input),
    createdAt: builder.createdAt.toISOString(),
    costUsd: rows.reduce((sum, r) => sum + Number(r.costUsd ?? 0), 0),
    stages,
    warnings: audit ? auditWarnings(audit.output, pages) : [],
  };
}

export type CancelResult =
  | { ok: true; runId: string }
  | { ok: false; status: number; reason: 'not_found' | 'no_run' | 'starting'; error: string };

export async function cancelRun(input: { websiteId: string; organizationId: string; actorUserId: string }): Promise<CancelResult> {
  const site = await prisma.website.findFirst({
    where: { id: input.websiteId, organizationId: input.organizationId },
    select: { activeRunId: true, liveReleaseId: true },
  });
  if (!site) return { ok: false, status: 404, reason: 'not_found', error: 'Not found' };
  const runId = site.activeRunId;
  if (!runId) return { ok: false, status: 409, reason: 'no_run', error: 'No build is running for this site' };
  if (runId.startsWith(RESERVATION_PREFIX)) {
    return { ok: false, status: 409, reason: 'starting', error: 'The build is still starting. Try again in a few seconds.' };
  }

  // The slot first: from here on no step of this run may build or publish.
  const freed = await prisma.website.updateMany({
    where: { id: input.websiteId, activeRunId: runId },
    data: { activeRunId: null, status: site.liveReleaseId ? 'PUBLISHED' : 'DRAFT' },
  });
  if (freed.count !== 1) return { ok: false, status: 409, reason: 'no_run', error: 'The build has already finished' };

  await prisma.buildJob.updateMany({
    where: { websiteId: input.websiteId, runId, status: { in: UNFINISHED } },
    data: { status: 'CANCELLED', error: 'Cancelled', completedAt: new Date() },
  });
  // PW-209: a request the cancelled run was waiting on can no longer be decided.
  await prisma.releaseApproval.updateMany({
    where: { websiteId: input.websiteId, runId, status: 'PENDING' },
    data: { status: 'CANCELLED', decidedAt: new Date() },
  });

  // PUSH-7: the slot is free and the stages closed (an approval it waited on too). Not awaited: a route calls this.
  publishSoon(...buildTopics(input.websiteId, input.organizationId), topics.site(input.websiteId).releases);

  try {
    await getRun(runId).cancel({ cancelReason: `Cancelled by user ${input.actorUserId}` });
  } catch (error) {
    // The run may already be over; its steps stop at the ownership check anyway.
    logger.warn('Could not cancel the workflow run', 'provisioning', {
      websiteId: input.websiteId,
      runId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return { ok: true, runId };
}

const ENDED = new Set(['completed', 'failed', 'cancelled']);

/**
 * Whether a run that still holds a site's slot has in fact ended (it crashed,
 * or was cancelled outside the app, before its last step freed the slot).
 * Unknown means no: a run that cannot be read is left alone.
 */
export async function runHasEnded(runId: string): Promise<boolean> {
  try {
    const run = getRun(runId);
    if (!(await run.exists)) return true;
    return ENDED.has(await run.status);
  } catch (error) {
    logger.warn('Could not read a workflow run', 'provisioning', {
      runId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
