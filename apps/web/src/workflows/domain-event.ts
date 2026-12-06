/**
 * PW-301: one domain event (lib/domain-events.ts), run as a workflow so the
 * work it starts survives restarts and runs in bounded steps:
 *   org.cascade   - the org's and its descendants' sites follow their effective status (PW-302)
 *   org.inherited - descendants' sites are re-assembled for inherited settings (PW-305)
 */
import { claimEventJob, finishEventJob, type ClaimedEvent } from './domain-event-steps';

export interface DomainEventRun {
  jobId: string;
}

async function runHandler(event: ClaimedEvent): Promise<Record<string, unknown>> {
  switch (event.kind) {
    default:
      return { handled: false };
  }
}

export async function handleDomainEvent(input: DomainEventRun): Promise<Record<string, unknown>> {
  'use workflow';
  const event = await claimEventJob(input.jobId);
  if (!event) return { skipped: 'already finished' };
  try {
    const result = await runHandler(event);
    await finishEventJob(input.jobId, { ok: true, result });
    return result;
  } catch (error) {
    await finishEventJob(input.jobId, { ok: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}
