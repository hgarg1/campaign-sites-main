/**
 * PW-301: the steps of a domain event (workflows/domain-event.ts). Each is a
 * "use step" function, retried on an ordinary error and safe to run twice.
 */
import type { Prisma } from '@prisma/client';
import { getStepMetadata } from 'workflow';
import { prisma } from '@/lib/database';
import type { DomainEventInput, DomainJobKind } from '@/lib/domain-events';
import { applyOrgStatus, cascadeOrgIds, type CascadeBatchResult } from '@/lib/org-cascade';
import type { FanOutTotals } from '@/lib/inherited-fanout';

/**
 * Loaded when a fan-out runs: it reaches the publish path (go-live policy, Next request
 * helpers), which everything that emits an event (governance, admin routes) should not load.
 */
const fanOut = () => import('@/lib/inherited-fanout');

export interface ClaimedEvent {
  kind: DomainJobKind;
  input: DomainEventInput;
}

/** Marks the job running. Null when it already finished (a second delivery of the same event). */
export async function claimEventJob(jobId: string): Promise<ClaimedEvent | null> {
  'use step';
  const job = await prisma.opsJob.findUnique({ where: { id: jobId }, select: { kind: true, input: true, status: true } });
  if (!job || job.status === 'COMPLETED' || job.status === 'CANCELLED') return null;
  await prisma.opsJob.update({
    where: { id: jobId },
    data: { status: 'IN_PROGRESS', startedAt: new Date(), attempt: getStepMetadata().attempt, error: null },
  });
  return { kind: job.kind as DomainJobKind, input: job.input as unknown as DomainEventInput };
}

export async function finishEventJob(
  jobId: string,
  outcome: { ok: true; result: Record<string, unknown> } | { ok: false; error: string },
): Promise<void> {
  'use step';
  await prisma.opsJob.update({
    where: { id: jobId },
    data: outcome.ok
      ? { status: 'COMPLETED', completedAt: new Date(), result: outcome.result as Prisma.InputJsonValue, error: null }
      : { status: 'FAILED', completedAt: new Date(), error: outcome.error.slice(0, 500) },
  });
}

/** PW-302: the org and every org below it. */
export async function listCascadeOrgs(orgId: string): Promise<string[]> {
  'use step';
  return cascadeOrgIds(orgId);
}

/** PW-302: sets the sites of one batch of orgs from their effective status. */
export async function applyCascadeBatch(orgIds: string[]): Promise<CascadeBatchResult> {
  'use step';
  return applyOrgStatus(orgIds);
}

/** B6: payer links the hierarchy change ended (lib/billing/links). */
export async function settleBillingLinks(orgId: string): Promise<{ ended: string[] }> {
  'use step';
  const { settleEndedLinks } = await import('@/lib/billing/links');
  return settleEndedLinks(orgId);
}

/** PW-305: the sites below an org that inherit its design. */
export async function listInheritingSites(orgId: string): Promise<string[]> {
  'use step';
  return (await fanOut()).inheritingSiteIds(orgId);
}

/** PW-305: a batch of sites re-released with what they inherit now. No model calls. */
export async function refreshInheritedSites(websiteIds: string[], actorUserId: string | null): Promise<FanOutTotals> {
  'use step';
  return (await fanOut()).refreshInheritedBatch(websiteIds, actorUserId);
}
