import type { Prisma } from '@prisma/client';
import { start } from 'workflow/api';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { handleDomainEvent } from '@/workflows/domain-event';

/**
 * PW-301: domain events. A change to an organization that its sites must
 * follow (its status, its place in the tree, its branding, integrations or
 * child policy) emits one event. The event is recorded as an OpsJob and runs
 * as a workflow (workflows/domain-event.ts), so the follow-up work survives
 * restarts and never slows down or fails the action that caused it.
 *
 * Every call site is listed in __tests__/provisioning/domain-events.test.ts.
 */

/** Each event and the kind of job that handles it. */
export const DOMAIN_EVENTS = {
  /** Status: the org's sites go down or come back (PW-302). */
  'org.suspended': 'org.cascade',
  'org.deactivated': 'org.cascade',
  'org.reactivated': 'org.cascade',
  /** A parent was added or removed: effective status and inherited settings can both change. */
  'org.reparented': 'org.cascade',
  /** Inherited settings: descendants' sites are re-assembled with no LLM calls (PW-305). */
  'org.branding_changed': 'org.inherited',
  'org.integrations_changed': 'org.inherited',
  'org.child_policy_changed': 'org.inherited',
} as const;

export type DomainEventType = keyof typeof DOMAIN_EVENTS;
export type DomainJobKind = (typeof DOMAIN_EVENTS)[DomainEventType];

export interface DomainEventPayload {
  /** The organization that changed. Its descendants are reached through it. */
  orgId: string;
  /** Who did it; null for the system. */
  actorUserId?: string | null;
  /** Where it came from, for the job list (e.g. "admin.suspend", "governance.SUSPEND"). */
  source: string;
}

export interface DomainEventInput extends DomainEventPayload {
  type: DomainEventType;
}

/** Which event a governance action emits, if any. */
export const GOVERNANCE_EVENTS: Partial<Record<string, DomainEventType>> = {
  SUSPEND: 'org.suspended',
  DEACTIVATE: 'org.deactivated',
  REACTIVATE: 'org.reactivated',
  ADD_PARENT: 'org.reparented',
  REMOVE_PARENT: 'org.reparented',
  ADD_CHILD: 'org.reparented',
  UPDATE_BRANDING: 'org.branding_changed',
  UPDATE_SETTINGS: 'org.branding_changed',
  UPDATE_INTEGRATIONS: 'org.integrations_changed',
  SET_CHILD_POLICY: 'org.child_policy_changed',
  REMOVE_CHILD_POLICY: 'org.child_policy_changed',
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** Starts the workflow for a recorded event and stores its run id. */
export async function startDomainEvent(jobId: string): Promise<string> {
  const run = await start(handleDomainEvent, [{ jobId }]);
  await prisma.opsJob.updateMany({ where: { id: jobId, runId: null }, data: { runId: run.runId, error: null } });
  return run.runId;
}

/**
 * Records the event and starts its workflow. Never throws: the action that
 * caused the event has already happened and must still succeed. When the
 * workflow cannot be started, the job stays PENDING with no run, the failure
 * is logged, and the sweep (retryUnstartedEvents, PW-309) starts it later.
 */
export async function emitDomainEvent(
  type: DomainEventType,
  payload: DomainEventPayload,
): Promise<{ ok: boolean; jobId: string | null }> {
  let jobId: string | null = null;
  try {
    const input: DomainEventInput = { type, ...payload, actorUserId: payload.actorUserId ?? null };
    const job = await prisma.opsJob.create({
      data: {
        kind: DOMAIN_EVENTS[type],
        subjectType: 'Organization',
        subjectId: payload.orgId,
        input: input as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    jobId = job.id;
    await startDomainEvent(job.id);
    return { ok: true, jobId };
  } catch (error) {
    logger.error('Could not start a domain event', 'domain-events', error, { type, orgId: payload.orgId, jobId });
    if (jobId) {
      await prisma.opsJob.update({ where: { id: jobId }, data: { error: `Not started: ${message(error)}` } }).catch(() => undefined);
    }
    return { ok: false, jobId };
  }
}

/** A start that failed is retried after this long, so a start still in flight is not doubled. */
export const RETRY_AFTER_MS = 5 * 60_000;
/** Events older than this are given up on (their job is marked FAILED). */
export const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;

/**
 * For the hygiene sweep (PW-309): starts events whose workflow never started.
 * Bounded per run; safe to run twice (a job that gained a run is skipped).
 */
export async function retryUnstartedEvents(
  opts: { limit?: number; now?: Date } = {},
): Promise<{ started: number; failed: number; gaveUp: number }> {
  const now = opts.now ?? new Date();
  const kinds = [...new Set(Object.values(DOMAIN_EVENTS))];
  const gaveUp = await prisma.opsJob.updateMany({
    where: { kind: { in: kinds }, status: 'PENDING', runId: null, createdAt: { lt: new Date(now.getTime() - GIVE_UP_AFTER_MS) } },
    data: { status: 'FAILED', completedAt: now, error: 'The event could not be started within a day' },
  });
  const due = await prisma.opsJob.findMany({
    where: {
      kind: { in: kinds },
      status: 'PENDING',
      runId: null,
      createdAt: { lt: new Date(now.getTime() - RETRY_AFTER_MS) },
    },
    orderBy: { createdAt: 'asc' },
    take: opts.limit ?? 50,
    select: { id: true },
  });
  let started = 0;
  let failed = 0;
  for (const job of due) {
    try {
      await startDomainEvent(job.id);
      await prisma.opsJob.update({ where: { id: job.id }, data: { attempt: { increment: 1 } } });
      started++;
    } catch (error) {
      failed++;
      await prisma.opsJob.update({ where: { id: job.id }, data: { error: `Not started: ${message(error)}` } }).catch(() => undefined);
    }
  }
  return { started, failed, gaveUp: gaveUp.count };
}
