/**
 * BILL-15 (docs/BILLING_PLAN.md B4, B9): what an organization's owners are told about its plan,
 * in the app and by email. Each notice is sent once (its key names the stage and the date it is
 * about, so a new grace or a new comp date is told afresh). The webhook sends the first one when
 * a payment fails; the hourly sweep (lib/billing/lifecycle) sends the rest and any it missed.
 *
 * An org billed through a payer (B6) has the payer's plan and standing: its owners hear about the
 * payer's, worded as the payer's, and their link goes to their own billing page.
 */
import type { BillingAccount } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { planEnded, standingOf } from '@/lib/billing/entitlements';

const DAY = 86_400_000;
/** B9: owners hear 14 and 3 days before a comp ends. */
export const COMP_NOTICE_DAYS = [14, 3] as const;
/**
 * B9, BILL-22: a Legacy plan given an end date has 60 days' notice: its owners hear as soon as it
 * has one (a day's margin for the hourly sweep), then 14 and 3 days before.
 */
export const LEGACY_NOTICE_DAYS = 61;
/** B4: owners hear when the grace starts, 7 days and 1 day before it ends, and when it has. */
export const GRACE_NOTICE_DAYS = [7, 1] as const;
/** A grace or comp that ended longer ago than this is not told about (the first sweep after deploy). */
export const ENDED_NOTICE_WINDOW_DAYS = 3;

export type NoticeStage = 'grace_start' | 'grace_7' | 'grace_1' | 'ended' | 'legacy_ending' | 'comp_14' | 'comp_3' | 'comp_ended';

type Account = Pick<BillingAccount, 'organizationId' | 'planKey' | 'status' | 'compReason' | 'compedUntil' | 'graceEndsAt' | 'stripeSubscriptionId'>;

const OVERDUE = new Set(['PAST_DUE', 'UNPAID']);

const dateLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The stage an account is at now, and the date it is about; null when there is nothing to tell. */
export function noticeStage(a: Account, now: Date): { stage: NoticeStage; about: Date } | null {
  const standing = standingOf(a, now);
  if (a.status === 'COMPED' && a.compedUntil) {
    const left = a.compedUntil.getTime() - now.getTime();
    if (left > 0) {
      if (left <= COMP_NOTICE_DAYS[1] * DAY) return { stage: 'comp_3', about: a.compedUntil };
      if (left <= COMP_NOTICE_DAYS[0] * DAY) return { stage: 'comp_14', about: a.compedUntil };
      if (a.compReason === 'LEGACY' && left <= LEGACY_NOTICE_DAYS * DAY) return { stage: 'legacy_ending', about: a.compedUntil };
      return null;
    }
    // Past its date: a grace (an organization above stopped paying) is told as a grace.
    if (standing === 'lapsed' && -left <= ENDED_NOTICE_WINDOW_DAYS * DAY) return { stage: 'comp_ended', about: a.compedUntil };
  }
  if (!a.graceEndsAt) return null;
  if (standing === 'grace') {
    const left = a.graceEndsAt.getTime() - now.getTime();
    if (left <= GRACE_NOTICE_DAYS[1] * DAY) return { stage: 'grace_1', about: a.graceEndsAt };
    if (left <= GRACE_NOTICE_DAYS[0] * DAY) return { stage: 'grace_7', about: a.graceEndsAt };
    return { stage: 'grace_start', about: a.graceEndsAt };
  }
  if (standing === 'lapsed' && planEnded(a, now) && now.getTime() - a.graceEndsAt.getTime() <= ENDED_NOTICE_WINDOW_DAYS * DAY) {
    return { stage: 'ended', about: a.graceEndsAt };
  }
  return null;
}

/** What to say. `via` is the payer's name when the notice goes to an org it pays for. */
export function noticeText(
  stage: NoticeStage,
  ctx: { orgName: string; planName: string; about: Date; overdue: boolean; arranged: boolean; via: string | null },
): { title: string; body: string } {
  const plan = `${ctx.planName} plan`;
  const date = dateLabel(ctx.about);
  if (ctx.via) {
    const whose = `${ctx.via}, which pays for ${ctx.orgName}`;
    const act = `An owner of ${ctx.via} can sort it out, or our team can help you set up a plan of your own.`;
    switch (stage) {
      case 'grace_start':
      case 'grace_7':
      case 'grace_1':
        return {
          title: `${ctx.via}’s plan needs attention`,
          body: ctx.overdue
            ? `A payment for the ${plan} of ${whose}, failed. Everything keeps working until ${date}. ${act}`
            : `The ${plan} of ${whose}, ends on ${date}. ${act}`,
        };
      case 'ended':
      case 'comp_ended':
        return {
          title: `${ctx.via}’s plan has ended`,
          body: `The ${plan} of ${whose}, has ended, so paid features are off for ${ctx.orgName}. Live sites, domains and forms keep working. ${act}`,
        };
      case 'legacy_ending':
      case 'comp_14':
      case 'comp_3':
        return { title: `${ctx.via}’s plan ends on ${date}`, body: `The ${plan} of ${whose}, ends on ${date}. ${act}` };
    }
  }
  const owner = 'Under Plans and billing, you can';
  switch (stage) {
    case 'grace_start':
      return ctx.overdue
        ? {
            title: `A payment for ${ctx.orgName} failed`,
            body: `We couldn’t take the payment for the ${plan}. Everything keeps working until ${date} while the card is tried again. ${owner} pay the open invoice or change the card.`,
          }
        : { title: `${ctx.orgName}’s plan ends on ${date}`, body: `${ctx.orgName} has no plan of its own after ${date}. ${owner} choose one.` };
    case 'grace_7':
    case 'grace_1':
      // The date, not "in 7 days": the first notice an owner gets may come at any point in the window.
      return ctx.overdue
        ? {
            title: `${ctx.orgName}’s plan ends on ${date}`,
            body: `The payment for the ${plan} hasn’t gone through. Everything keeps working until ${date}; after that paid features stop. ${owner} pay the open invoice or change the card.`,
          }
        : { title: `${ctx.orgName}’s plan ends on ${date}`, body: `${ctx.orgName} has no plan of its own after ${date}. ${owner} choose one.` };
    case 'ended':
      return {
        title: `${ctx.orgName}’s plan has ended`,
        body: `The ${plan} has ended${ctx.overdue ? ' because its payment didn’t go through' : ''}, so paid features are off. Live sites, domains and forms keep working. ${owner} ${ctx.overdue ? 'pay the open invoice' : 'choose a plan'}.`,
      };
    case 'legacy_ending':
      return {
        title: `${ctx.orgName}’s ${plan} ends on ${date}`,
        body: `${ctx.orgName} is on the ${plan}, which has no charge, until ${date}. Nothing changes before then. ${owner} choose a plan to keep your limits and features after that date.`,
      };
    case 'comp_14':
    case 'comp_3':
      return {
        title: `${ctx.orgName}’s ${plan} ends on ${date}`,
        body: ctx.arranged
          ? // While it runs, the billing page offers no plans (arranged with our team), so: after the date.
            `The ${plan} our team set up for ${ctx.orgName} ends on ${date}. To keep it, contact our team. After ${date}, you can choose a plan under Plans and billing.`
          : `The ${plan} ends on ${date}. ${owner} choose a plan.`,
      };
    case 'comp_ended':
      return {
        title: `${ctx.orgName}’s plan has ended`,
        body: `The ${plan} ${ctx.arranged ? 'our team set up ' : ''}ended on ${date}, so paid features are off. Live sites, domains and forms keep working. ${owner} choose a plan.`,
      };
  }
}

/**
 * Tells the account's owners (and the owners of each live org billed through it) about the stage
 * it is at now, once. `limit` caps how many orgs hear in one call; the rest hear on the next sweep.
 * Never throws. Returns how many orgs were told.
 */
export async function sendPlanNotices(account: Account, now: Date, opts: { limit?: number; members?: string[] } = {}): Promise<number> {
  const at = noticeStage(account, now);
  if (!at) return 0;
  try {
    const [org, plan] = await Promise.all([
      prisma.organization.findUnique({ where: { id: account.organizationId }, select: { name: true, deletedAt: true } }),
      prisma.billingPlan.findUnique({ where: { key: account.planKey }, select: { name: true } }),
    ]);
    if (!org || org.deletedAt) return 0;
    const base = {
      planName: plan?.name ?? account.planKey,
      about: at.about,
      overdue: OVERDUE.has(account.status),
      arranged: !!account.compReason && account.compReason !== 'LEGACY',
    };
    const day = at.about.toISOString();
    let told = 0;
    const tell = async (orgId: string, orgName: string, via: string | null) => {
      const { title, body } = noticeText(at.stage, { ...base, orgName, via });
      const r = await notifyOrgAdmins({
        type: 'BILLING_NOTICE',
        organizationId: orgId,
        key: `billing:${at.stage}:${account.organizationId}:${day}`,
        title,
        body,
        actionPath: `/tenant/${orgId}/settings/billing`,
        actionText: 'Open Plans and billing',
        data: { organizationId: orgId, payerOrgId: account.organizationId, stage: at.stage },
        roles: ['OWNER'],
      });
      if (r.sent) told++;
    };
    await tell(account.organizationId, org.name, null);
    const members = opts.members ?? [];
    if (members.length) {
      // Those told already, in one read: a big pool is not looked up org by org every hour.
      const key = `billing:${at.stage}:${account.organizationId}:${day}`;
      const sent = await prisma.notification.findMany({
        where: { type: 'BILLING_NOTICE', orgId: { in: members }, data: { path: ['noticeKey'], equals: key } },
        select: { orgId: true },
        distinct: ['orgId'],
      });
      const done = new Set(sent.map((n) => n.orgId));
      const names = await prisma.organization.findMany({ where: { id: { in: members.filter((m) => !done.has(m)) }, deletedAt: null }, select: { id: true, name: true } });
      for (const m of names) {
        if (opts.limit !== undefined && told >= opts.limit) break;
        await tell(m.id, m.name, org.name);
      }
    }
    return told;
  } catch (error) {
    logger.warn('Could not send a plan notice', 'billing', { organizationId: account.organizationId, stage: at.stage, error: error instanceof Error ? error.message : String(error) });
    return 0;
  }
}
