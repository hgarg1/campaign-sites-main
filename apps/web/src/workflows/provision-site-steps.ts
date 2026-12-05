/**
 * PW-203: the steps of the provisioning run. Each one is a "use step"
 * function: it runs with full Node.js access, its result is persisted, and it
 * is retried on an ordinary error (a FatalError ends the run). Every step is
 * safe to run twice.
 */
import type { BuildStage, Prisma } from '@prisma/client';
import { FatalError, getStepMetadata } from 'workflow';
import { prisma } from '@/lib/database';
import { goLiveAfterJob } from '@/lib/go-live-policy';
import { notifyRunOutcome } from '@/lib/build-notifications';
import { createRelease, loadIngestSource } from '@campaignsites/provisioning-core';
import { ingestBrief, ingestInputHash } from '@campaignsites/ai-pipeline';

export const STAGES: BuildStage[] = ['BUILDER', 'AUDITOR_1', 'CICD_BUILDER', 'AUDITOR_2', 'DEPLOYMENT'];

export interface ProvisionInput {
  websiteId: string;
  organizationId: string;
  /** The `pending:…` value admission put in Website.activeRunId before the run had an id. */
  reservation: string;
  /** One BuildJob row per stage, created PENDING by admission. */
  jobIds: Record<BuildStage, string>;
  /** Who asked for the run; recorded as the release's creator and publisher. */
  actorUserId: string;
  /** Whether the actor may publish. Without it the release is built and held. */
  canPublish: boolean;
  /** `websiteId:specHash` of the draft at admission (or `websiteId:unbuilt`). */
  key: string;
  mode: 'initial' | 'rebuild';
}

export type RunOutcome =
  | { ok: true; releaseId: string; live: boolean; held?: string }
  | { ok: false; error: string };

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

/** Swaps the reservation for the real run id (admission does the same; whichever lands first wins). */
export async function claimRun(input: ProvisionInput, runId: string): Promise<void> {
  'use step';
  await prisma.website.updateMany({
    where: { id: input.websiteId, activeRunId: input.reservation },
    data: { activeRunId: runId },
  });
  await prisma.buildJob.updateMany({
    where: { id: { in: Object.values(input.jobIds) } },
    data: { runId },
  });
}

export async function startStage(jobId: string): Promise<void> {
  'use step';
  await prisma.buildJob.updateMany({
    where: { id: jobId, status: { in: ['PENDING', 'IN_PROGRESS'] } },
    data: { status: 'IN_PROGRESS', startedAt: new Date(), attempt: getStepMetadata().attempt },
  });
}

/** Only a running stage completes: a stage cancelled meanwhile (PW-210) stays CANCELLED. */
export async function completeStage(
  jobId: string,
  result: { output?: Record<string, unknown>; releaseId?: string } = {},
): Promise<void> {
  'use step';
  await prisma.buildJob.updateMany({
    where: { id: jobId, status: 'IN_PROGRESS' },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
      ...(result.output ? { output: json(result.output) } : {}),
      ...(result.releaseId ? { releaseId: result.releaseId } : {}),
    },
  });
}

/**
 * PW-210: a cancelled run has lost the site's slot. Steps with effects (a model
 * call, a release, publishing) check first, so a step already queued when the
 * cancel landed does nothing.
 */
async function assertStillActive(input: ProvisionInput, runId: string): Promise<void> {
  const site = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { activeRunId: true } });
  if (!site) throw new FatalError('The website no longer exists');
  if (site.activeRunId !== runId && site.activeRunId !== input.reservation) {
    throw new FatalError('The build was cancelled');
  }
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/**
 * BUILDER, part 1 (PW-205): the campaign facts from the brief and the forms.
 * The result is written to the stage row before the step returns, so a retry
 * after that point makes no second model call. A result for the same inputs
 * (brief bytes, form facts, description, model, ingest version) from an
 * earlier run is reused, so a rebuild does not pay for it again. A brief that
 * cannot be read ends the run with a message for the user.
 */
export async function ingestStage(input: ProvisionInput, runId: string): Promise<Record<string, unknown>> {
  'use step';
  const jobId = input.jobIds.BUILDER;
  const job = await prisma.buildJob.findUnique({ where: { id: jobId }, select: { output: true } });
  const done = obj(job?.output).ingest;
  if (done && typeof done === 'object') return done as Record<string, unknown>;
  await assertStillActive(input, runId);

  const loaded = await loadIngestSource(input.websiteId);
  if (!loaded.ok) throw new FatalError(loaded.message);
  const { briefRef, ...source } = loaded.source;
  const inputHash = await ingestInputHash(source);

  const previous = await prisma.buildJob.findFirst({
    where: {
      websiteId: input.websiteId,
      stage: 'BUILDER',
      status: 'COMPLETED',
      id: { not: jobId },
      output: { path: ['ingest', 'inputHash'], equals: inputHash },
    },
    orderBy: { completedAt: 'desc' },
    select: { id: true, output: true },
  });

  let ingest: Record<string, unknown>;
  const reused = obj(obj(previous?.output).ingest);
  if (previous && reused.inputHash === inputHash) {
    ingest = { ...reused, reusedFrom: previous.id };
  } else {
    const out = await ingestBrief({ buildJobId: jobId, organizationId: input.organizationId }, source);
    if (!out.ok) throw new FatalError(out.message);
    ingest = { ...out.result, inputHash, briefRef, reusedFrom: null };
  }
  await prisma.buildJob.update({ where: { id: jobId }, data: { output: json({ ingest }) } });
  return ingest;
}

/** CICD_BUILDER: builds and stores the release from the current draft (idempotent by spec hash). */
export async function buildRelease(input: ProvisionInput, runId: string): Promise<{ releaseId: string; created: boolean }> {
  'use step';
  await assertStillActive(input, runId);
  const result = await createRelease(input.websiteId, input.actorUserId, { runId });
  if (!result.ok) {
    if (result.reason === 'not_found') throw new FatalError('The website no longer exists');
    const issues = result.issues
      .filter((i) => i.severity === 'error')
      .slice(0, 5)
      .map((i) => `${i.path}: ${i.message}`)
      .join('; ');
    throw new FatalError(`The site does not build yet. ${issues}`);
  }
  return { releaseId: result.release.id, created: result.created };
}

/** DEPLOYMENT: goes live through the go-live policy (D1), or holds the release. */
export async function deployRelease(
  input: ProvisionInput,
  releaseId: string,
  runId: string,
): Promise<{ live: boolean; held?: string }> {
  'use step';
  await assertStillActive(input, runId);
  if (!input.canPublish) {
    return { live: false, held: 'Your role does not allow publishing. The release is ready for someone who can.' };
  }
  const outcome = await goLiveAfterJob({ websiteId: input.websiteId, releaseId, actorUserId: input.actorUserId });
  if (outcome.live) return { live: true };
  if (outcome.held) return { live: false, held: outcome.reason };
  throw new FatalError(`Publishing failed: ${outcome.error.error}`);
}

/**
 * Always the last step. Closes the stage rows (the running one fails, later
 * ones are cancelled), frees the site's run slot and sets its status: a site
 * that is live stays PUBLISHED; otherwise DRAFT after success, FAILED after
 * failure. A run that is no longer the site's active run (it was cancelled)
 * leaves the site alone. Returns whether the run still owned the site.
 */
export async function finishRun(input: ProvisionInput, runId: string, outcome: RunOutcome): Promise<boolean> {
  'use step';
  const ids = Object.values(input.jobIds);
  if (!outcome.ok) {
    const now = new Date();
    await prisma.buildJob.updateMany({
      where: { id: { in: ids }, status: 'IN_PROGRESS' },
      data: { status: 'FAILED', error: outcome.error, completedAt: now },
    });
    await prisma.buildJob.updateMany({
      where: { id: { in: ids }, status: 'PENDING' },
      data: { status: 'CANCELLED', completedAt: now },
    });
  }

  const site = await prisma.website.findUnique({
    where: { id: input.websiteId },
    select: { liveReleaseId: true },
  });
  if (!site) return false;
  const status = site.liveReleaseId ? 'PUBLISHED' : outcome.ok ? 'DRAFT' : 'FAILED';
  const freed = await prisma.website.updateMany({
    where: { id: input.websiteId, activeRunId: { in: [runId, input.reservation] } },
    data: { activeRunId: null, status },
  });
  return freed.count === 1;
}

/** PW-210: WEBSITE_PUBLISHED or WEBSITE_BUILD_FAILED, in-app and by email (once per run). */
export async function notifyOutcome(input: ProvisionInput, runId: string, outcome: RunOutcome): Promise<void> {
  'use step';
  await notifyRunOutcome({
    websiteId: input.websiteId,
    organizationId: input.organizationId,
    runId,
    actorUserId: input.actorUserId,
    outcome,
  });
}
