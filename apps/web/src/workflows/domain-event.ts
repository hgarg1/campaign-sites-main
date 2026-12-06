/**
 * PW-301: one domain event (lib/domain-events.ts), run as a workflow so the
 * work it starts survives restarts and runs in bounded steps:
 *   org.cascade   - the org's and its descendants' sites follow their effective status (PW-302)
 *   org.inherited - descendants' sites are re-assembled for inherited settings (PW-305)
 */
import { applyCascadeBatch, claimEventJob, finishEventJob, listCascadeOrgs, type ClaimedEvent } from './domain-event-steps';

export interface DomainEventRun {
  jobId: string;
}

/** Orgs per cascade step: the workflow file imports nothing with side effects, so the number lives here. */
export const CASCADE_BATCH = 100;

/** PW-302: every site below the org follows its effective status, a batch of orgs per step. */
async function orgCascade(orgId: string): Promise<Record<string, unknown>> {
  const orgIds = await listCascadeOrgs(orgId);
  const total = { orgs: orgIds.length, suspended: 0, restored: 0, purgeFailed: 0 };
  for (let i = 0; i < orgIds.length; i += CASCADE_BATCH) {
    const r = await applyCascadeBatch(orgIds.slice(i, i + CASCADE_BATCH));
    total.suspended += r.suspended;
    total.restored += r.restored;
    total.purgeFailed += r.purgeFailed;
  }
  return total;
}

async function runHandler(event: ClaimedEvent): Promise<Record<string, unknown>> {
  switch (event.kind) {
    case 'org.cascade':
      return orgCascade(event.input.orgId);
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
