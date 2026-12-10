/**
 * PW-301: one domain event (lib/domain-events.ts), run as a workflow so the
 * work it starts survives restarts and runs in bounded steps:
 *   org.cascade   - the org's and its descendants' sites follow their effective status (PW-302)
 *   org.inherited - descendants' live sites are re-released with what they inherit now (PW-305);
 *                   org.reparented runs it after the cascade
 */
import {
  applyCascadeBatch,
  claimEventJob,
  finishEventJob,
  listCascadeOrgs,
  listInheritingSites,
  refreshInheritedSites,
  settleBillingLinks,
  type ClaimedEvent,
} from './domain-event-steps';

export interface DomainEventRun {
  jobId: string;
}

/** Orgs per cascade step: the workflow file imports nothing with side effects, so the number lives here. */
export const CASCADE_BATCH = 100;
/** Sites per inherited-change step: each is verified, so batches stay small. */
export const INHERITED_BATCH = 10;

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

/** PW-305: descendants' live sites re-released with what they inherit now, a batch per step. */
async function inheritedFanOut(orgId: string, actorUserId: string | null): Promise<Record<string, unknown>> {
  const ids = await listInheritingSites(orgId);
  const total: Record<string, number> = { sites: ids.length };
  for (let i = 0; i < ids.length; i += INHERITED_BATCH) {
    const r = await refreshInheritedSites(ids.slice(i, i + INHERITED_BATCH), actorUserId);
    for (const [k, v] of Object.entries(r)) total[k] = (total[k] ?? 0) + v;
  }
  return total;
}

async function runHandler(event: ClaimedEvent): Promise<Record<string, unknown>> {
  const actor = event.input.actorUserId ?? null;
  switch (event.kind) {
    case 'org.cascade': {
      // A new parent can end who pays for the org or those below it (BILL-6): settled first, as
      // it is quick and the site work after it can take minutes or fail.
      const billing = event.input.type === 'org.reparented' ? await settleBillingLinks(event.input.orgId) : null;
      const cascade = await orgCascade(event.input.orgId);
      // A new parent can bring a different design lock as well as a different status.
      if (billing) return { ...cascade, inherited: await inheritedFanOut(event.input.orgId, actor), billing };
      return cascade;
    }
    case 'org.inherited':
      return inheritedFanOut(event.input.orgId, actor);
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
