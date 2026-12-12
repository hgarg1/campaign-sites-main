/**
 * BILL-15, BILL-16, BILL-19 (docs/BILLING_PLAN.md): the billing lifecycle the hourly hygiene sweep
 * keeps (lib/hygiene, `billing`). Each part is bounded per run and safe to run twice; whatever a run
 * leaves, the next picks up.
 *
 * - notices: owners hear about a grace, a comp ending and a plan that ended (lib/billing/notices).
 *   A grace and a comp end by the clock (standingOf); nothing needs writing for them to take effect.
 * - links: an org billed through a payer that no longer holds (deleted, moved out from above it,
 *   itself billed through someone) goes back to its own account with the unlink grace (B4, B6).
 * - closed: an org deleted or deactivated (its own status, or one above it) stops being charged:
 *   its live subscription is cancelled at the period end (BILL-19).
 * - stale: a subscription whose period ended with no event since is read again from Stripe, so a
 *   missed webhook cannot leave a renewal, a lapse or a scheduled downgrade unapplied (BILL-16).
 * - crm: B11, Salesforce and HubSpot sync after the plan stops including it.
 */
import { Prisma, type BillingAccount } from '@prisma/client';
import type Stripe from 'stripe';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { entitlements, poolMembers, validPayer } from '@/lib/billing/entitlements';
import { endInvalidLink } from '@/lib/billing/links';
import { ENDED_NOTICE_WINDOW_DAYS, COMP_NOTICE_DAYS, LEGACY_NOTICE_DAYS, noticeStage, sendPlanNotices } from '@/lib/billing/notices';
import { ensureAccount } from '@/lib/billing/admin';
import { stripeClient } from '@/lib/billing/stripe';
import { crmPausesAt, resumeCrmSync } from '@/lib/billing/crm-pause';
import { syncSubscription } from '@/lib/billing/stripe-sync';

const DAY = 86_400_000;
/** B11: owners and admins hear when sync will pause, 7 days before, and when it has. */
export const CRM_NOTICE_DAYS = 7;
const CRM_PROVIDERS = ['salesforce', 'hubspot'];
/** Statuses with a subscription that can still charge. */
const CHARGING = ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID', 'INCOMPLETE'] as const;

const PER_RUN = { notices: 200, links: 100, closed: 20, stale: 20, crm: 200, crmMarked: 500 };
/** A part that cannot move a row tries it again only after this, and others go first meanwhile. */
const RETRY_AFTER_MS = 6 * 3_600_000;
const CRM_CURSOR_KEY = 'billing.crmSweepCursor';
/** How far Stripe's canceled_at may be from the moment we closed a subscription and still be ours. */
const REOPEN_TOLERANCE_S = 300;

async function readCursor(key: string): Promise<string> {
  const row = await prisma.systemConfig.findUnique({ where: { key }, select: { value: true } });
  const after = (row?.value as { after?: unknown } | null)?.after;
  return typeof after === 'string' ? after : '';
}

async function writeCursor(key: string, after: string): Promise<void> {
  await prisma.systemConfig.upsert({ where: { key }, create: { key, value: { after } }, update: { value: { after } } });
}

/** Moves an account to the back of the sweeps' queues (they take the least recently touched first). */
async function sendToBack(organizationId: string, now: Date): Promise<void> {
  await prisma.billingAccount.updateMany({ where: { organizationId }, data: { updatedAt: now } }).catch(() => undefined);
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

// ─── Notices ─────────────────────────────────────────────────────────────────

/** Every account with something to tell now: a grace or comp in its notice window, or one just ended. */
export async function sendDueNotices(now: Date): Promise<{ told: number; accounts: number }> {
  const recent = new Date(now.getTime() - ENDED_NOTICE_WINDOW_DAYS * DAY);
  const where = {
    organization: { deletedAt: null },
    OR: [
      // Any live grace (its start is told too), or one that ended in the window.
      { graceEndsAt: { gt: recent } },
      { status: 'COMPED' as const, compedUntil: { gt: recent, lte: new Date(now.getTime() + COMP_NOTICE_DAYS[0] * DAY) } },
      // A Legacy plan given an end date (BILL-22) is told 60 days ahead.
      { status: 'COMPED' as const, compReason: 'LEGACY' as const, compedUntil: { gt: now, lte: new Date(now.getTime() + LEGACY_NOTICE_DAYS * DAY) } },
    ],
  };
  let told = 0;
  let seen = 0;
  // Every account in the window, a page at a time: one told already costs a lookup, so however
  // many there are, those not yet told are reached (up to the cap; the rest next hour).
  let after: string | undefined;
  for (;;) {
    const page = await prisma.billingAccount.findMany({
      where: after ? { ...where, organizationId: { gt: after } } : where,
      orderBy: { organizationId: 'asc' },
      take: 500,
    });
    if (!page.length || told >= PER_RUN.notices) break;
    after = page[page.length - 1].organizationId;
    told += await noticePage(page, now, PER_RUN.notices - told, () => seen++);
    if (page.length < 500) break;
  }
  return { told, accounts: seen };
}

async function noticePage(accounts: BillingAccount[], now: Date, cap: number, counted: () => void): Promise<number> {
  let told = 0;
  for (const a of accounts) {
    if (told >= cap) break;
    if (!noticeStage(a, now)) continue;
    // An org paid for by a valid payer has the payer's standing; its own grace or comp is not in force.
    if (a.billedByOrgId && (await validPayer(a.organizationId, a.billedByOrgId))) continue;
    counted();
    const members = (await poolMembers(a.organizationId, now)).live;
    told += await sendPlanNotices(a, now, { members, limit: cap - told });
  }
  return told;
}

// ─── Payer links ─────────────────────────────────────────────────────────────

/**
 * Links that no longer hold, found in one query (the payer deleted, itself billed through someone,
 * or no longer above the org) and ended one by one, each checked again under the links lock.
 * A deleted org's link stays: its month still counts against the payer's pool (B6).
 */
export async function repairPayerLinks(now: Date): Promise<{ ended: number; failed: number }> {
  const broken = await prisma.$queryRaw<Array<{ organizationId: string; billedByOrgId: string }>>`
    SELECT a."organizationId", a."billedByOrgId"
    FROM "billing_accounts" a
    JOIN "organizations" o ON o."id" = a."organizationId" AND o."deletedAt" IS NULL
    JOIN "organizations" p ON p."id" = a."billedByOrgId"
    LEFT JOIN "billing_accounts" pa ON pa."organizationId" = p."id"
    WHERE a."billedByOrgId" IS NOT NULL
      AND (
        p."deletedAt" IS NOT NULL
        OR pa."billedByOrgId" IS NOT NULL
        OR a."billedByOrgId" = a."organizationId"
        OR NOT EXISTS (
          SELECT 1 FROM "organization_ancestry" x
          WHERE x."ancestorId" = a."billedByOrgId" AND x."descendantId" = a."organizationId" AND x."depth" > 0
        )
      )
    ORDER BY a."organizationId"
    LIMIT ${PER_RUN.links}`;
  let ended = 0;
  let failed = 0;
  for (const link of broken) {
    try {
      if (await endInvalidLink(link.organizationId, link.billedByOrgId, now)) ended++;
    } catch (error) {
      failed++;
      logger.warn('Could not end a payer link that no longer holds', 'billing', { organizationId: link.organizationId, error: message(error) });
    }
  }
  return { ended, failed };
}

// ─── Closed organizations (BILL-19) ──────────────────────────────────────────

/**
 * Cancels the org's live subscription at the period end, if it has one that is not already ending.
 * A scheduled change (a downgrade) is released first: Stripe refuses to cancel a subscription a
 * schedule manages. The webhook then records it; `cancelAtPeriodEnd` is set here too, so the next
 * sweep does not ask again. Throws on a Stripe failure (the next sweep retries).
 */
export async function cancelAtPeriodEnd(stripe: Stripe, account: Pick<BillingAccount, 'organizationId' | 'stripeSubscriptionId'>, why: string): Promise<boolean> {
  if (!account.stripeSubscriptionId) return false;
  let sub: Stripe.Subscription;
  try {
    sub = await stripe.subscriptions.retrieve(account.stripeSubscriptionId);
  } catch (e) {
    // Deleted in Stripe's dashboard: it charges nothing more. Recorded, so the sweep stops asking.
    if ((e as { code?: string })?.code !== 'resource_missing') throw e;
    await prisma.billingAccount.updateMany({
      where: { organizationId: account.organizationId, stripeSubscriptionId: account.stripeSubscriptionId },
      data: { cancelAtPeriodEnd: true, pendingPlanKey: null },
    });
    return false;
  }
  if (sub.status === 'canceled' || sub.status === 'incomplete_expired') return false;
  if (!sub.cancel_at_period_end) {
    const schedule = typeof sub.schedule === 'string' ? sub.schedule : sub.schedule?.id;
    // The downgrade the schedule held (its next phase's price) is kept in the metadata, so a
    // reactivation can schedule it again (reopenSubscription).
    let pendingPrice = '';
    if (schedule) {
      const held = await stripe.subscriptionSchedules.retrieve(schedule);
      const end = held.current_phase?.end_date ?? 0;
      const next = held.phases.find((ph) => end > 0 && ph.start_date >= end);
      const price = next?.items[0]?.price;
      pendingPrice = (typeof price === 'string' ? price : price?.id) ?? '';
      await stripe.subscriptionSchedules.release(schedule);
    }
    // When we closed it: a reactivation renews only our cancellation, not one its owner made later.
    const closedAt = String(Math.floor(Date.now() / 1000));
    await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true, metadata: { closedReason: why.slice(0, 200), closedPendingPrice: pendingPrice, closedAt } });
  }
  await prisma.billingAccount.updateMany({
    where: { organizationId: account.organizationId, stripeSubscriptionId: sub.id },
    data: { cancelAtPeriodEnd: true, pendingPlanKey: null },
  });
  await writeAuditLog({ orgId: account.organizationId, actorUserId: 'system', action: 'billing.close', extra: { subscriptionId: sub.id, why } });
  return true;
}

/** Live subscriptions of orgs deleted or deactivated (their own status, or one above them). */
export async function closeSubscriptionsOfClosedOrgs(now: Date): Promise<{ cancelled: number; failed: number; skipped?: number }> {
  // A read of the status (the domain-events call-site check looks for status writes).
  const deactivated = { ownStatus: { equals: 'DEACTIVATED' as const } };
  const closed = {
    OR: [{ deletedAt: { not: null } }, deactivated, { ancestors: { some: { depth: { gt: 0 }, ancestor: deactivated } } }],
  };
  const accounts = await prisma.billingAccount.findMany({
    where: { stripeSubscriptionId: { not: null }, status: { in: [...CHARGING] }, cancelAtPeriodEnd: false, organization: closed },
    select: { organizationId: true, stripeSubscriptionId: true, organization: { select: { deletedAt: true } } },
    // The least recently touched first: one that failed went to the back.
    orderBy: { updatedAt: 'asc' },
    take: PER_RUN.closed,
  });
  if (!accounts.length) return { cancelled: 0, failed: 0 };
  const stripe = stripeClient();
  if (!stripe) {
    logger.error('Closed organizations still have live subscriptions, and Stripe is not configured to cancel them', 'billing', { count: accounts.length, at: now.toISOString() });
    return { cancelled: 0, failed: 0, skipped: accounts.length };
  }
  let cancelled = 0;
  let failed = 0;
  for (const a of accounts) {
    try {
      if (await cancelAtPeriodEnd(stripe, a, a.organization.deletedAt ? 'organization deleted' : 'organization deactivated')) cancelled++;
    } catch (error) {
      failed++;
      await sendToBack(a.organizationId, now);
      logger.warn('Could not cancel the subscription of a closed organization', 'billing', { organizationId: a.organizationId, error: message(error) });
    }
  }
  return { cancelled, failed };
}

// ─── Stale subscriptions (BILL-16) ───────────────────────────────────────────

/**
 * Subscriptions whose period ended over two hours ago with no Stripe event since: read again, as the
 * webhook would have. A renewal, a lapse into past due or a scheduled downgrade then applies.
 */
export async function resyncStaleSubscriptions(now: Date): Promise<{ synced: number; failed: number }> {
  const before = new Date(now.getTime() - 2 * 3_600_000);
  const stale = await prisma.$queryRaw<Array<{ stripeSubscriptionId: string; organizationId: string }>>`
    SELECT "stripeSubscriptionId", "organizationId" FROM "billing_accounts"
    WHERE "stripeSubscriptionId" IS NOT NULL
      AND "status"::text IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID', 'INCOMPLETE')
      AND "currentPeriodEnd" < ${before}
      AND ("stripeSyncedAt" IS NULL OR "stripeSyncedAt" < "currentPeriodEnd")
      AND "updatedAt" < ${new Date(now.getTime() - RETRY_AFTER_MS)}
    ORDER BY "updatedAt"
    LIMIT ${PER_RUN.stale}`;
  if (!stale.length) return { synced: 0, failed: 0 };
  const stripe = stripeClient();
  if (!stripe) return { synced: 0, failed: 0 };
  let synced = 0;
  let failed = 0;
  for (const s of stale) {
    try {
      await syncSubscription(stripe, s.stripeSubscriptionId, { now });
      synced++;
    } catch (error) {
      failed++;
      logger.warn('Could not read a subscription again', 'billing', { organizationId: s.organizationId, error: message(error) });
    } finally {
      // Read again or not, it waits its turn: one Stripe cannot move (an unknown price, which also
      // alerts the admins) is tried again in six hours, not every hour ahead of the rest.
      await sendToBack(s.organizationId, now);
    }
  }
  return { synced, failed };
}

// ─── CRM sync after the plan stops including it (B11) ────────────────────────

const dateLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

async function crmNotice(organizationId: string, stage: 'lost' | 'soon' | 'paused', lostAt: Date, payerName: string | null): Promise<void> {
  const pauses = crmPausesAt(lostAt)!;
  const when = dateLabel(pauses);
  // The plan is the payer's when another organization pays (B6): say whose, since only it can change it.
  const whose = payerName ? `The plan of ${payerName}, which pays for your organization,` : 'Your plan';
  const text = {
    lost: {
      title: 'Salesforce and HubSpot sync will pause',
      body: `${whose} no longer includes Salesforce and HubSpot sync. Contributions keep going to your CRM until ${when}; after that they are kept on your Contributions page and sent once the plan includes it again.`,
    },
    soon: {
      title: `Salesforce and HubSpot sync pauses on ${when}`,
      body: `${whose} no longer includes Salesforce and HubSpot sync, so it pauses on ${when}. Contributions are still recorded on your Contributions page, and are sent once the plan includes it again.`,
    },
    paused: {
      title: 'Salesforce and HubSpot sync has paused',
      body: `${whose} no longer includes Salesforce and HubSpot sync. New contributions are recorded on your Contributions page and sent to your CRM once the plan includes it again.`,
    },
  }[stage];
  await notifyOrgAdmins({
    type: 'BILLING_NOTICE',
    organizationId,
    key: `billing:crm_${stage}:${organizationId}:${lostAt.toISOString()}`,
    ...text,
    actionPath: `/tenant/${organizationId}/settings/billing`,
    actionText: 'See plans',
    data: { organizationId, stage: `crm_${stage}` },
  });
}

/**
 * Every org with a CRM integration (its own or a site's), and every org marked: marks when the plan
 * stops including sync, clears the mark (and resumes) when it includes it again, and tells owners
 * and admins when it will pause, 7 days before, and when it has.
 */
export async function checkCrmSync(now: Date): Promise<{ marked: number; cleared: number; resumed: number; told: number }> {
  // Every marked org each run (to tell, clear or resume), and the unmarked ones with a CRM in turns:
  // a cursor carries on where the last run stopped, so every org is reached however many there are.
  const marked = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT b."organizationId" AS "id" FROM "billing_accounts" b JOIN "organizations" o ON o."id" = b."organizationId"
    WHERE b."crmSyncLostAt" IS NOT NULL AND o."deletedAt" IS NULL
    ORDER BY b."crmSyncLostAt"
    LIMIT ${PER_RUN.crmMarked}`;
  const cursor = await readCursor(CRM_CURSOR_KEY);
  const turn = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT o."id" FROM "organizations" o
    WHERE o."deletedAt" IS NULL AND o."id" > ${cursor} AND (
      EXISTS (SELECT 1 FROM "organization_integrations" i WHERE i."organizationId" = o."id" AND i."isActive" AND lower(i."provider") IN (${Prisma.join(CRM_PROVIDERS)}))
      OR EXISTS (SELECT 1 FROM "integrations" i JOIN "websites" w ON w."id" = i."websiteId" WHERE w."organizationId" = o."id" AND i."isActive" AND lower(i."provider") IN (${Prisma.join(CRM_PROVIDERS)}))
    )
    ORDER BY o."id"
    LIMIT ${PER_RUN.crm}`;
  // A short page means the end of the list: the next run starts again from the beginning.
  await writeCursor(CRM_CURSOR_KEY, turn.length < PER_RUN.crm ? '' : turn[turn.length - 1].id);
  const ids = [...new Set([...marked, ...turn].map((r) => r.id))];
  const out = { marked: 0, cleared: 0, resumed: 0, told: 0 };
  for (const id of ids) {
    try {
      const e = await entitlements(id, now);
      const has = e.features.crmSync;
      const payerName = async () =>
        e.payerOrgId === id ? null : ((await prisma.organization.findUnique({ where: { id: e.payerOrgId }, select: { name: true } }))?.name ?? 'the organization that pays for yours');
      const account = await prisma.billingAccount.findUnique({ where: { organizationId: id }, select: { crmSyncLostAt: true } });
      const lostAt = account?.crmSyncLostAt ?? null;
      if (has) {
        if (lostAt) {
          await prisma.billingAccount.update({ where: { organizationId: id }, data: { crmSyncLostAt: null } });
          out.cleared++;
          out.resumed += await resumeCrmSync(id);
        }
        continue;
      }
      if (!lostAt) {
        await ensureAccount(id);
        const { count } = await prisma.billingAccount.updateMany({ where: { organizationId: id, crmSyncLostAt: null }, data: { crmSyncLostAt: now } });
        if (count) {
          out.marked++;
          await crmNotice(id, 'lost', now, await payerName());
          out.told++;
        }
        continue;
      }
      const left = crmPausesAt(lostAt)!.getTime() - now.getTime();
      if (left <= 0) {
        await crmNotice(id, 'paused', lostAt, await payerName());
        out.told++;
      } else if (left <= CRM_NOTICE_DAYS * DAY) {
        await crmNotice(id, 'soon', lostAt, await payerName());
        out.told++;
      }
    } catch (error) {
      logger.warn('Could not check CRM sync against the plan', 'billing', { organizationId: id, error: message(error) });
    }
  }
  return out;
}

// ─── The sweep ───────────────────────────────────────────────────────────────

/** The hourly billing sweep. Each part runs even when another failed; a failure is in the report. */
export async function sweepBilling(now = new Date()): Promise<Record<string, number>> {
  const parts: Array<[string, () => Promise<Record<string, number | undefined>>]> = [
    ['links', () => repairPayerLinks(now)],
    ['closed', () => closeSubscriptionsOfClosedOrgs(now)],
    ['stale', () => resyncStaleSubscriptions(now)],
    ['notices', () => sendDueNotices(now)],
    ['crm', () => checkCrmSync(now)],
  ];
  const report: Record<string, number> = {};
  for (const [name, run] of parts) {
    try {
      for (const [k, v] of Object.entries(await run())) if (typeof v === 'number') report[`${name}_${k}`] = v;
    } catch (error) {
      report[`${name}_error`] = 1;
      logger.error('Billing sweep part failed', 'billing', error, { part: name });
    }
  }
  return report;
}

/**
 * BILL-19: right after an org is deleted or deactivated, its live subscription is cancelled at the
 * period end. Never throws: a failure is logged, and the hourly sweep (closeSubscriptionsOfClosedOrgs)
 * tries again.
 */
export async function closeOrgSubscription(organizationId: string, why: string): Promise<void> {
  try {
    const account = await prisma.billingAccount.findUnique({
      where: { organizationId },
      select: { organizationId: true, stripeSubscriptionId: true, status: true, cancelAtPeriodEnd: true },
    });
    if (!account?.stripeSubscriptionId || account.cancelAtPeriodEnd || !(CHARGING as readonly string[]).includes(account.status)) return;
    const stripe = stripeClient();
    if (!stripe) return;
    await cancelAtPeriodEnd(stripe, account, why);
  } catch (error) {
    logger.warn('Could not cancel a closed organization’s subscription; the hourly sweep will retry', 'billing', { organizationId, error: message(error) });
  }
}

/** BILL-19: how many live orgs are billed through this one (deleting it is refused while any are). */
export async function orgsPaidFor(tx: Prisma.TransactionClient, organizationId: string): Promise<number> {
  return tx.billingAccount.count({ where: { billedByOrgId: organizationId, organization: { deletedAt: null } } });
}

/**
 * BILL-19: an org reactivated (and every org below it no longer under a deactivated one) is charged
 * again: each subscription a deactivation set to end is renewed, and a downgrade the owner had
 * scheduled is scheduled again. Never throws; what cannot be done is told to the admins.
 */
export async function reopenClosedSubscriptions(organizationId: string): Promise<number> {
  try {
    const stripe = stripeClient();
    if (!stripe) return 0;
    const { getDescendantIds } = await import('@/lib/ancestry');
    const ids = [organizationId, ...(await getDescendantIds(organizationId))];
    const deactivated = { ownStatus: { equals: 'DEACTIVATED' as const } };
    const accounts = await prisma.billingAccount.findMany({
      where: {
        organizationId: { in: ids },
        stripeSubscriptionId: { not: null },
        cancelAtPeriodEnd: true,
        organization: { deletedAt: null, NOT: [deactivated, { ancestors: { some: { depth: { gt: 0 }, ancestor: deactivated } } }] },
      },
      select: { organizationId: true, stripeSubscriptionId: true, organization: { select: { name: true } } },
    });
    let reopened = 0;
    for (const a of accounts) {
      try {
        if (await reopenSubscription(stripe, a)) reopened++;
      } catch (error) {
        logger.warn('Could not renew a reactivated organization’s subscription', 'billing', { organizationId: a.organizationId, error: message(error) });
        const { notifyAdmins } = await import('@/lib/notifications');
        await notifyAdmins({
          type: 'BILLING_ALERT',
          title: 'A reactivated organization’s subscription still ends',
          body: `${a.organization.name}’s subscription (${a.stripeSubscriptionId}) was set to end when its organization was deactivated, and could not be renewed automatically. Renew it in Stripe, and schedule any downgrade the owner had chosen.`,
          data: { organizationId: a.organizationId, subscriptionId: a.stripeSubscriptionId },
        }).catch(() => undefined);
      }
    }
    return reopened;
  } catch (error) {
    logger.warn('Could not look for subscriptions to renew after a reactivation', 'billing', { organizationId, error: message(error) });
    return 0;
  }
}

/** Renews one subscription a deactivation set to end; one its owner cancelled stays cancelled. */
export async function reopenSubscription(stripe: Stripe, account: Pick<BillingAccount, 'organizationId' | 'stripeSubscriptionId'>): Promise<boolean> {
  const sub = await stripe.subscriptions.retrieve(account.stripeSubscriptionId!);
  if (sub.status === 'canceled' || sub.status === 'incomplete_expired') return false;
  if (!sub.cancel_at_period_end || sub.metadata?.closedReason !== 'organization deactivated') return false;
  // Stripe stamps canceled_at when cancellation is asked for: one made after ours (the owner renewed,
  // then cancelled again) is the owner's, and stays.
  const closedAt = Number(sub.metadata?.closedAt);
  if (!Number.isFinite(closedAt) || !sub.canceled_at || sub.canceled_at > closedAt + REOPEN_TOLERANCE_S) return false;
  const pendingPrice = sub.metadata?.closedPendingPrice || '';
  await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false, metadata: { closedReason: '', closedPendingPrice: '', closedAt: '' } });
  await prisma.billingAccount.updateMany({ where: { organizationId: account.organizationId, stripeSubscriptionId: sub.id }, data: { cancelAtPeriodEnd: false } });
  await writeAuditLog({ orgId: account.organizationId, actorUserId: 'system', action: 'billing.close', extra: { subscriptionId: sub.id, why: 'organization reactivated', reopened: true } });
  if (pendingPrice) {
    try {
      await rescheduleDowngrade(stripe, sub, pendingPrice);
    } catch (error) {
      // Renewed, but not the downgrade: say exactly that, so the owner is not charged more than chosen.
      logger.warn('Renewed a reactivated organization’s subscription, but not its downgrade', 'billing', { organizationId: account.organizationId, error: message(error) });
      const { notifyAdmins } = await import('@/lib/notifications');
      await notifyAdmins({
        type: 'BILLING_ALERT',
        title: 'A reactivated organization’s downgrade was not scheduled again',
        body: `Subscription ${sub.id} was renewed, but the downgrade its owner had chosen (to price ${pendingPrice}) could not be scheduled again. Schedule it in Stripe, so they are not charged more than they chose.`,
        data: { organizationId: account.organizationId, subscriptionId: sub.id, price: pendingPrice },
      }).catch(() => undefined);
    }
  }
  return true;
}

/** The downgrade again, as the portal schedules one: this period as it is, then the new price. */
async function rescheduleDowngrade(stripe: Stripe, sub: Stripe.Subscription, pendingPrice: string): Promise<void> {
  {
    const item = sub.items.data[0];
    const current = typeof item?.price === 'string' ? item.price : item?.price?.id;
    if (!current || sub.items.data.length !== 1) throw new Error('The subscription does not have exactly one item');
    const schedule = await stripe.subscriptionSchedules.create({ from_subscription: sub.id });
    const phase = schedule.phases[0];
    await stripe.subscriptionSchedules.update(schedule.id, {
      end_behavior: 'release',
      proration_behavior: 'none',
      phases: [
        { items: [{ price: current, quantity: item.quantity ?? 1 }], start_date: phase.start_date, end_date: phase.end_date },
        { items: [{ price: pendingPrice, quantity: 1 }], duration: { interval: 'month', interval_count: 1 } },
      ],
    });
  }
}
