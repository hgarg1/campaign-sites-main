/**
 * PW-301: the steps of a domain event (workflows/domain-event.ts). Each is a
 * "use step" function, retried on an ordinary error and safe to run twice.
 */
import type { Prisma } from '@prisma/client';
import { getStepMetadata } from 'workflow';
import { prisma } from '@/lib/database';
import type { DomainEventInput, DomainJobKind } from '@/lib/domain-events';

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
