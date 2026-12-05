/**
 * PW-203: admission of a provisioning run.
 *
 * Every way of starting a run (tenant rebuild, create with `build: true`, and
 * the admin rebuild of PW-212) comes through `admitRun`, which:
 *   1. refuses a suspended or deactivated org (`org_inactive`),
 *   2. enforces this month's build quota and the LLM budget estimate
 *      (`build_quota_exceeded`, `llm_budget_exceeded`),
 *   3. takes the site's single run slot with one conditional update
 *      (`activeRunId IS NULL`), so two concurrent requests cannot both start a
 *      run: the database decides, not a read-then-write check (`run_active`),
 *   4. creates the run's BuildJob rows (one per stage, PENDING),
 *   5. starts the workflow and records its run id (`start_failed` if it
 *      cannot be started, with the slot released again).
 *
 * A slot still held by a run that has ended (it crashed, or was cancelled
 * outside the app, before its last step freed the slot) is reclaimed, and the
 * dead run's unfinished stages are cancelled (PW-210).
 *
 * The quota and budget checks are estimates read before the slot is taken:
 * two sites of one org admitted at the same instant can both pass them. One
 * run per site is the invariant the database enforces.
 */
import { randomUUID } from 'crypto';
import type { BuildStage, WebsiteStatus } from '@prisma/client';
import { start } from 'workflow/api';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { checkMemberPermission } from '@/lib/member-policy';
import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { draftSpecHash } from '@campaignsites/provisioning-core';
import { provisionSite } from '@/workflows/provision-site';
import { STAGES, type ProvisionInput } from '@/workflows/provision-site-steps';
import { runHasEnded } from '@/lib/build-runs';

export const LIMITS_CONFIG_KEY = 'provisioning.limits';

export interface ProvisioningLimits {
  /** Runs one org may start per calendar month (UTC). */
  buildsPerMonth: number;
  /** What one run is assumed to spend on models, before it has spent anything. */
  estimatedBuildUsd: number;
  /** Model spend one org may reach per calendar month (UTC). */
  llmBudgetUsdPerMonth: number;
}

/** Defaults until plans exist (D5); AI_PIPELINE.md sets the $5 build and $500 monthly figures. */
export const DEFAULT_LIMITS: ProvisioningLimits = {
  buildsPerMonth: 50,
  estimatedBuildUsd: 5,
  llmBudgetUsdPerMonth: 500,
};

/** A reservation older than this was left by a request that died before starting its run. */
export const STALE_RESERVATION_MS = 5 * 60 * 1000;
const RESERVATION_PREFIX = 'pending:';

export type AdmissionRefusal =
  | 'org_inactive'
  | 'build_quota_exceeded'
  | 'llm_budget_exceeded'
  | 'run_active'
  | 'not_found'
  | 'start_failed';

export type AdmissionResult =
  | { ok: true; runId: string }
  | { ok: false; status: number; reason: AdmissionRefusal; error: string; runId?: string | null };

export interface AdmitRunInput {
  websiteId: string;
  organizationId: string;
  actorUserId: string;
  mode: 'initial' | 'rebuild';
  source: 'tenant' | 'create' | 'admin';
  /** Override the actor's publish permission (an admin is not an org member). Computed when omitted. */
  canPublish?: boolean;
  /** Why a platform admin started the run (PW-212); kept on the run's stage rows. */
  justification?: string;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

export async function getProvisioningLimits(): Promise<ProvisioningLimits> {
  const row = await prisma.systemConfig.findUnique({ where: { key: LIMITS_CONFIG_KEY } });
  const v = (row?.value ?? {}) as Record<string, unknown>;
  return {
    buildsPerMonth: num(v.buildsPerMonth, DEFAULT_LIMITS.buildsPerMonth),
    estimatedBuildUsd: num(v.estimatedBuildUsd, DEFAULT_LIMITS.estimatedBuildUsd),
    llmBudgetUsdPerMonth: num(v.llmBudgetUsdPerMonth, DEFAULT_LIMITS.llmBudgetUsdPerMonth),
  };
}

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Runs started this month (one BUILDER row per run) and the model spend recorded on their stages. */
export async function monthlyUsage(organizationId: string, now = new Date()) {
  const since = monthStart(now);
  const scope = { website: { organizationId }, createdAt: { gte: since } };
  const [runs, spend] = await Promise.all([
    prisma.buildJob.count({ where: { ...scope, stage: 'BUILDER', status: { not: 'CANCELLED' } } }),
    prisma.buildJob.aggregate({ where: scope, _sum: { costUsd: true } }),
  ]);
  return { runs, spentUsd: Number(spend._sum.costUsd ?? 0) };
}

function refuse(status: number, reason: AdmissionRefusal, error: string, runId?: string | null): AdmissionResult {
  return { ok: false, status, reason, error, ...(runId !== undefined ? { runId } : {}) };
}

function reservationAge(value: string, now: number): number | null {
  if (!value.startsWith(RESERVATION_PREFIX)) return null;
  const at = Number(value.slice(RESERVATION_PREFIX.length).split(':')[0]);
  return Number.isFinite(at) ? now - at : null;
}

/** Takes the run slot; reclaims it once from a stale reservation or a run that has ended. */
async function reserveSlot(
  websiteId: string,
  organizationId: string,
  reservation: string,
): Promise<{ ok: true } | { ok: false; current: string | null }> {
  const take = (activeRunId: string | null) =>
    prisma.website.updateMany({
      where: { id: websiteId, organizationId, activeRunId },
      data: { activeRunId: reservation, status: 'BUILDING' },
    });

  if ((await take(null)).count === 1) return { ok: true };

  const site = await prisma.website.findFirst({
    where: { id: websiteId, organizationId },
    select: { activeRunId: true },
  });
  const current = site?.activeRunId ?? null;
  const age = current ? reservationAge(current, Date.now()) : null;
  if (current && age !== null && age > STALE_RESERVATION_MS && (await take(current)).count === 1) {
    logger.warn('Reclaimed a stale run reservation', 'provisioning', { websiteId });
    return { ok: true };
  }
  if (current && age === null && (await runHasEnded(current)) && (await take(current)).count === 1) {
    await prisma.buildJob.updateMany({
      where: { websiteId, runId: current, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      data: { status: 'CANCELLED', error: 'The run ended without finishing', completedAt: new Date() },
    });
    logger.warn('Reclaimed the slot of a run that had ended', 'provisioning', { websiteId, runId: current });
    return { ok: true };
  }
  return { ok: false, current };
}

export async function admitRun(input: AdmitRunInput): Promise<AdmissionResult> {
  const { websiteId, organizationId, actorUserId } = input;

  if (!(await isOrgAccessible(organizationId))) {
    return refuse(403, 'org_inactive', 'This organization is suspended or deactivated');
  }

  const site = await prisma.website.findFirst({
    where: { id: websiteId, organizationId },
    select: { id: true, status: true },
  });
  if (!site) return refuse(404, 'not_found', 'Not found');

  const [limits, usage] = await Promise.all([getProvisioningLimits(), monthlyUsage(organizationId)]);
  if (usage.runs >= limits.buildsPerMonth) {
    return refuse(429, 'build_quota_exceeded', `This organization has used its ${limits.buildsPerMonth} builds for the month`);
  }
  if (usage.spentUsd + limits.estimatedBuildUsd > limits.llmBudgetUsdPerMonth) {
    return refuse(
      429,
      'llm_budget_exceeded',
      `Another build (about $${limits.estimatedBuildUsd}) would pass this month's $${limits.llmBudgetUsdPerMonth} model budget`,
    );
  }

  const hash = await draftSpecHash(websiteId);
  const key = `${websiteId}:${hash ?? 'unbuilt'}`;
  const previousStatus: WebsiteStatus = site.status;
  const reservation = `${RESERVATION_PREFIX}${Date.now()}:${randomUUID()}`;

  const slot = await reserveSlot(websiteId, organizationId, reservation);
  if (!slot.ok) {
    const runId = slot.current && !slot.current.startsWith(RESERVATION_PREFIX) ? slot.current : null;
    return refuse(409, 'run_active', 'A build is already running for this site', runId);
  }

  const canPublish =
    input.canPublish ?? (await checkMemberPermission(organizationId, actorUserId, 'websites', 'publish'));

  let jobIds: Record<BuildStage, string> | null = null;
  try {
    const jobs = await prisma.$transaction(
      STAGES.map((stage) =>
        prisma.buildJob.create({
          data: {
            websiteId,
            stage,
            status: 'PENDING',
            input: {
              key,
              mode: input.mode,
              source: input.source,
              canPublish,
              actorUserId,
              ...(input.justification ? { justification: input.justification } : {}),
            },
          },
          select: { id: true, stage: true },
        }),
      ),
    );
    jobIds = Object.fromEntries(jobs.map((j) => [j.stage, j.id])) as Record<BuildStage, string>;

    const runInput: ProvisionInput = {
      websiteId,
      organizationId,
      reservation,
      jobIds,
      actorUserId,
      canPublish,
      key,
      mode: input.mode,
    };
    const run = await start(provisionSite, [runInput]);

    // The run's first step does the same swap; whichever lands first wins.
    await prisma.website.updateMany({
      where: { id: websiteId, activeRunId: reservation },
      data: { activeRunId: run.runId },
    });
    await prisma.buildJob.updateMany({ where: { id: { in: Object.values(jobIds) } }, data: { runId: run.runId } });
    return { ok: true, runId: run.runId };
  } catch (error) {
    logger.error('Could not start a provisioning run', 'provisioning', error, { websiteId });
    await releaseSlot(websiteId, reservation, previousStatus, jobIds);
    return refuse(503, 'start_failed', 'The build could not be started. Try again in a moment.');
  }
}

async function releaseSlot(
  websiteId: string,
  reservation: string,
  previousStatus: WebsiteStatus,
  jobIds: Record<BuildStage, string> | null,
): Promise<void> {
  try {
    if (jobIds) {
      await prisma.buildJob.updateMany({
        where: { id: { in: Object.values(jobIds) } },
        data: { status: 'CANCELLED', error: 'The run could not be started', completedAt: new Date() },
      });
    }
    await prisma.website.updateMany({
      where: { id: websiteId, activeRunId: reservation },
      data: { activeRunId: null, status: previousStatus },
    });
  } catch (error) {
    // The reservation then goes stale and the next admission reclaims it.
    logger.error('Could not release a run reservation', 'provisioning', error, { websiteId });
  }
}

/** The JSON body of a refusal: a specific `reason` (and the current `runId` on 409). */
export function refusalBody(r: Extract<AdmissionResult, { ok: false }>) {
  return { error: r.error, reason: r.reason, ...(r.runId !== undefined ? { runId: r.runId } : {}) };
}
