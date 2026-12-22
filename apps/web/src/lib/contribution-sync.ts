/**
 * PW-405: sends stored contribution events (PW-404) to the CRM the site uses:
 * its own CRM integration, else its org's (`effectiveIntegrations`); an event
 * that came through the org's own fundraising integration uses the org's CRM.
 *
 * - The donor becomes a contact (found by email, else created), and the
 *   contribution a record linked to it: a HubSpot deal or a Salesforce
 *   opportunity, closed won, named "<Processor> <event key>". Refunds, voids
 *   and chargebacks are records with a negative amount. Cancellations of a
 *   recurring gift carry no money and are not sent.
 * - Each event is claimed with a conditional update before it is sent, so a
 *   webhook-started run and the 15-minute schedule never send it twice; the
 *   CRM writes look up before they create, so a run interrupted between the
 *   CRM and our database is finished, not duplicated, by the next.
 * - A failure is retried with backoff (1 min, 15 min, 1 h, 4 h, 12 h). After
 *   six attempts, or at once when the CRM rejects the request itself, the
 *   event is dead-lettered: the org's owners and admins hear (once a day at
 *   most), the admin monitoring page lists it, and it can be retried by hand.
 * - Sync errors are scrubbed of credentials and the donor's email.
 * - B11: 30 days after the org's plan stopped including CRM sync, events are held (`paused`)
 *   rather than sent, and go out once the plan includes it again (lib/billing/lifecycle).
 */
import { Prisma } from '@prisma/client';
import { start } from 'workflow/api';
import { decryptConfig, effectiveIntegrations, IntegrationSecretsUnavailableError, orgAadFor } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { crmClient, CrmError } from '@/lib/crm-clients';
import { contributionSyncRun } from '@/workflows/contribution-sync';
import { crmSyncPaused } from '@/lib/billing/crm-pause';
import { topics } from '@/lib/live-topics';
import { publishTracked } from '@/lib/live-tracked';

export const MAX_ATTEMPTS = 6;
export const BACKOFF_MS = [60_000, 15 * 60_000, 60 * 60_000, 4 * 3_600_000, 12 * 3_600_000];
const LOCK_MS = 5 * 60_000;
const KEEP_PAYLOAD_MS = 30 * 86_400_000;
const CRM_PROVIDERS = new Set(['salesforce', 'hubspot']);
const PROCESSOR: Record<string, string> = { actblue: 'ActBlue', anedot: 'Anedot', winred: 'WinRed' };
const NEGATIVE = new Set(['refund', 'void', 'chargeback']);

export type SyncOutcome = 'synced' | 'skipped' | 'failed' | 'dead' | 'busy' | 'waiting' | 'paused';

/** B11: what a held contribution says. */
export const PAUSED_REASON = 'Held: your plan no longer includes Salesforce and HubSpot sync. It is sent once the plan includes it again.';
type Deps = { now?: Date; fetchFn?: typeof fetch };

type Crm = { provider: string; config: Record<string, string> } | { skip: string } | { wait: true };

async function crmFor(event: { organizationId: string; websiteId: string | null }): Promise<Crm> {
  const rows = event.websiteId
    ? await effectiveIntegrations(event.websiteId, { type: 'CRM' })
    : (
        await prisma.organizationIntegration.findMany({
          where: { organizationId: event.organizationId, type: 'CRM', isActive: true },
          orderBy: { createdAt: 'asc' },
          select: { provider: true, config: true },
        })
      ).map((r) => ({ ...r, aad: orgAadFor(event.organizationId, r.provider) }));
  const row = rows.find((r) => CRM_PROVIDERS.has(r.provider));
  if (!row) return { skip: rows.length ? `Contributions cannot be sent to ${rows[0].provider}.` : 'No CRM integration is set up.' };
  try {
    return { provider: row.provider, config: decryptConfig(row.config, row.aad) };
  } catch (error) {
    if (error instanceof IntegrationSecretsUnavailableError) return { wait: true };
    throw new CrmError('The CRM credentials could not be read. Save them again.', true);
  }
}

async function notifyDead(organizationId: string, now: Date): Promise<void> {
  await notifyOrgAdmins({
    type: 'CONTRIBUTION_SYNC_FAILED',
    organizationId,
    // At most one notice a day, however many events fail.
    key: `contribution-sync-dead:${organizationId}:${now.toISOString().slice(0, 10)}`,
    title: 'Some contributions could not be sent to your CRM',
    body: 'We tried several times and gave up. Open Contributions to see the reason, fix it (usually the CRM credentials), and retry.',
    actionPath: `/tenant/${organizationId}/contributions`,
    actionText: 'See contributions',
    data: { organizationId },
  }).catch((error) => logger.warn('Could not send the contribution sync notice', 'contributions', { organizationId, error: error instanceof Error ? error.message : String(error) }));
}

/** Sends one event, if it is not already being sent. */
export async function syncContribution(id: string, deps: Deps = {}): Promise<SyncOutcome> {
  const now = deps.now ?? new Date();
  const claimed = await prisma.contributionEvent.updateMany({
    where: { id, syncStatus: { in: ['pending', 'failed'] }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { lockedUntil: new Date(now.getTime() + LOCK_MS) },
  });
  if (claimed.count === 0) return 'busy';
  const event = await prisma.contributionEvent.findUniqueOrThrow({ where: { id } });
  // PUSH-7: the org's contributions page (and, for one given up on, the platform's monitoring page).
  // Not awaited: a workflow step awaits publishesSettled().
  const settle = async (data: Prisma.ContributionEventUpdateInput) => {
    const row = await prisma.contributionEvent.update({ where: { id }, data: { ...data, lockedUntil: null } });
    publishTracked(topics.org(event.organizationId).contributions, ...(data.syncStatus === 'dead' ? [topics.admin.monitoring] : []));
    return row;
  };
  const skip = async (reason: string) => {
    await settle({ syncStatus: 'skipped', syncError: reason, nextAttemptAt: null });
    return 'skipped' as const;
  };

  if (event.kind === 'cancellation') return skip('A cancelled recurring gift carries no amount; nothing to send.');
  if (event.kind === 'other' || event.amountCents === null) return skip('Not a contribution we could read.');

  try {
    if (await crmSyncPaused(event.organizationId, now)) {
      await settle({ syncStatus: 'paused', syncError: PAUSED_REASON, nextAttemptAt: null });
      return 'paused';
    }
    const crm = await crmFor(event);
    if ('wait' in crm) {
      // The platform cannot open credentials right now: not the event's fault, so no attempt is used.
      await settle({});
      return 'waiting';
    }
    if ('skip' in crm) return skip(crm.skip);

    const client = await crmClient(crm.provider, crm.config, [event.donorEmail ?? ''], deps.fetchFn);
    const contactId = await client.contact({ email: event.donorEmail, firstName: event.donorFirstName, lastName: event.donorLastName });
    const processor = PROCESSOR[event.provider] ?? event.provider;
    const notes = [
      `${processor} ${event.kind}, received by webhook.`,
      event.refcode ? `Refcode: ${event.refcode}.` : '',
      event.formName ? `Form: ${event.formName}.` : '',
      event.recurring ? 'Recurring.' : '',
      // PW-406: WinRed's webhooks are not signed.
      event.provider === 'winred' ? 'Unverified: WinRed does not sign its webhooks; check against WinRed before relying on it.' : '',
    ].filter(Boolean);
    const recordId = await client.record(
      {
        name: `${processor} ${event.eventKey}`,
        amountCents: NEGATIVE.has(event.kind) ? -Math.abs(event.amountCents) : event.amountCents,
        occurredAt: event.occurredAt ?? event.receivedAt,
        description: notes.join(' '),
      },
      contactId,
    );
    await settle({ syncStatus: 'synced', syncedAt: now, syncError: null, nextAttemptAt: null, syncAttempts: { increment: 1 }, crmProvider: client.provider, crmContactId: contactId, crmRecordId: recordId });
    return 'synced';
  } catch (error) {
    const crmError = error instanceof CrmError ? error : new CrmError('Something went wrong sending this contribution.', true);
    if (!(error instanceof CrmError)) logger.warn('Contribution sync failed unexpectedly', 'contributions', { id, error: error instanceof Error ? error.message : String(error) });
    const attempts = event.syncAttempts + 1;
    const dead = !crmError.retryable || attempts >= MAX_ATTEMPTS;
    await settle({
      syncStatus: dead ? 'dead' : 'failed',
      syncAttempts: attempts,
      syncError: crmError.message,
      nextAttemptAt: dead ? null : new Date(now.getTime() + BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]),
    });
    if (dead) await notifyDead(event.organizationId, now);
    return dead ? 'dead' : 'failed';
  }
}

/** Events due now: new ones, and failed ones whose backoff is over. Oldest first. */
export async function syncDue(opts: Deps & { limit?: number; organizationId?: string } = {}): Promise<Record<SyncOutcome, number>> {
  const now = opts.now ?? new Date();
  const due = await prisma.contributionEvent.findMany({
    where: {
      ...(opts.organizationId ? { organizationId: opts.organizationId } : {}),
      OR: [
        { syncStatus: 'pending', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        { syncStatus: 'failed', nextAttemptAt: { lte: now } },
      ],
      AND: [{ OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] }],
    },
    orderBy: { receivedAt: 'asc' },
    take: opts.limit ?? 50,
    select: { id: true },
  });
  const out: Record<SyncOutcome, number> = { synced: 0, skipped: 0, failed: 0, dead: 0, busy: 0, waiting: 0, paused: 0 };
  for (const { id } of due) out[await syncContribution(id, { ...opts, now })] += 1;
  return out;
}

/** Starts a sync of the org's due events now (the webhook's call); the schedule covers a start that fails. */
export async function startContributionSync(organizationId: string): Promise<boolean> {
  try {
    await start(contributionSyncRun, [{ organizationId }]);
    return true;
  } catch (error) {
    logger.warn('Could not start a contribution sync', 'contributions', { organizationId, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Puts dead-lettered events (all of the org's, or the ones given) back in the queue with fresh attempts. */
export async function retryDead(organizationId: string, ids?: string[]): Promise<number> {
  const { count } = await prisma.contributionEvent.updateMany({
    where: { organizationId, syncStatus: 'dead', ...(ids ? { id: { in: ids } } : {}) },
    data: { syncStatus: 'pending', syncAttempts: 0, syncError: null, nextAttemptAt: null, lockedUntil: null },
  });
  if (count) {
    publishTracked(topics.org(organizationId).contributions, topics.admin.monitoring);
    await startContributionSync(organizationId);
  }
  return count;
}

/** The hygiene sweep: the raw body is dropped 30 days after the event is settled. */
export async function clearSettledPayloads(opts: { now?: Date } = {}): Promise<{ cleared: number }> {
  const now = opts.now ?? new Date();
  const { count } = await prisma.contributionEvent.updateMany({
    where: { syncStatus: { in: ['synced', 'skipped', 'dead'] }, receivedAt: { lt: new Date(now.getTime() - KEEP_PAYLOAD_MS) }, NOT: [{ payload: { equals: Prisma.DbNull } }] },
    data: { payload: Prisma.DbNull },
  });
  return { cleared: count };
}
