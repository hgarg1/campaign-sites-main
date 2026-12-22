/**
 * PW-306: what happens after someone submits the get-started form.
 *
 * For each intake: a DRAFT website from the default template, with the
 * intake's details in `campaignInfo` and the brief linked
 * (`campaignInfo.briefIntakeId`, which the pipeline's ingest reads); the team
 * invited through the org's invite flow; the onboarding notice the form
 * promises ("Check your email for onboarding instructions"); and a note to
 * the platform's admins. Then the intake is `processed`.
 *
 * Safe to run again at any point: the intake is claimed before work starts,
 * the site is found by its brief link before one is made, invites refresh
 * rather than duplicate, and both notices are sent once per intake. An
 * invite address that is not an email is reported to the owner and skipped;
 * it never fails the intake. Nothing here builds the site or calls a model.
 */
import type { Prisma } from '@prisma/client';
import { start } from 'workflow/api';
import { instantiateTemplate, listTemplates } from '@campaignsites/site-components/src/templates';
import { resolveSiteDesignLock } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { createNotification } from '@/lib/notifications';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { createOrgInvite } from '@/lib/org-invites';
import { listSiteTemplates, loadSiteTemplate, orgParty } from '@/lib/site-templates';
import { slugCandidates, slugify } from '@/lib/website-slug';
import { isSlugHeld, releaseExpiredHold } from '@/lib/site-lifecycle';
import { countSites, withinLimit } from '@/lib/billing/gates';
import { entitlements, onFreePlan } from '@/lib/billing/entitlements';
import type { BillingRefusal } from '@/lib/billing/entitlements';
import { processIntakeRun } from '@/workflows/process-intake';
import { topics } from '@/lib/live-topics';
import { publishTracked } from '@/lib/live-tracked';

/** A claim older than this belonged to a run that died; another may take over. */
export const STALE_CLAIM_MS = 15 * 60_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type IntakeOutcome =
  | { status: 'processed'; websiteId: string; created: boolean; added: string[]; invited: string[]; invalid: string[] }
  /** BILL-7: the org already has every site its plan allows; the owners are told, and it is not retried. */
  | { status: 'refused'; reason: BillingRefusal['reason']; error: string }
  | { status: 'skipped'; reason: 'already processed' | 'not found' | 'in progress' };

/** Splits, trims and checks the invite list; the owner's own address is dropped. */
export function sortInvites(raw: string[], ownerEmail: string | null): { valid: string[]; invalid: string[] } {
  const valid = new Set<string>();
  const invalid: string[] = [];
  for (const entry of raw.flatMap((r) => r.split(/[,;\s]+/))) {
    const email = entry.trim().toLowerCase();
    if (!email) continue;
    if (email.length > 254 || !EMAIL.test(email)) invalid.push(entry.trim().slice(0, 100));
    else if (email !== ownerEmail?.toLowerCase()) valid.add(email);
  }
  return { valid: [...valid], invalid };
}

async function claim(intakeId: string, now: Date): Promise<'claimed' | 'processed' | 'busy' | 'missing'> {
  const fresh = await prisma.getStartedIntake.updateMany({ where: { id: intakeId, status: { in: ['submitted', 'failed'] } }, data: { status: 'processing' } });
  if (fresh.count === 1) return 'claimed';
  const stale = await prisma.getStartedIntake.updateMany({
    where: { id: intakeId, status: 'processing', updatedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
    data: { status: 'processing' },
  });
  if (stale.count === 1) return 'claimed';
  const row = await prisma.getStartedIntake.findUnique({ where: { id: intakeId }, select: { status: true } });
  return !row ? 'missing' : row.status === 'processed' ? 'processed' : 'busy';
}

function electionDateOf(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

type Intake = NonNullable<Awaited<ReturnType<typeof loadIntake>>>;

function loadIntake(intakeId: string) {
  return prisma.getStartedIntake.findUnique({
    where: { id: intakeId },
    select: {
      id: true, userId: true, organizationId: true, campaignName: true, officeSought: true, electionDate: true, timeline: true,
      teamSize: true, budgetRange: true, donationPlatform: true, crmPlatform: true, emailPlatform: true, goals: true,
      teamInvites: true, notes: true, user: { select: { email: true, name: true } },
    },
  });
}

/**
 * The intake's site: the one already linked to it, or a new DRAFT from the default template.
 * BILL-7: a new site counts against the plan like any other (every plan allows a new org's
 * first one), under the org's limits lock.
 */
async function siteFor(intake: Intake): Promise<{ id: string; created: boolean } | { refused: BillingRefusal }> {
  const linked = await prisma.website.findFirst({
    where: { organizationId: intake.organizationId, campaignInfo: { path: ['briefIntakeId'], equals: intake.id } },
    select: { id: true },
  });
  if (linked) return { id: linked.id, created: false };

  // The first template the site wizard offers (the seeded rows), else the built-in default.
  const offered = (await listSiteTemplates())[0];
  const seeded = offered ? await loadSiteTemplate(offered.id) : null;
  const template = seeded ?? listTemplates()[0];
  const [lock, party] = await Promise.all([resolveSiteDesignLock(intake.organizationId), orgParty(intake.organizationId)]);
  const spec = instantiateTemplate(template, {
    name: intake.campaignName,
    office: intake.officeSought,
    party,
    direction: lock?.direction,
    brand: lock?.brand,
    accent: lock?.accent,
  });
  const data = {
    name: intake.campaignName.slice(0, 120),
    templateId: seeded ? seeded.key : null,
    electionDate: electionDateOf(intake.electionDate),
    campaignInfo: {
      templateKey: template.key,
      source: 'intake',
      briefIntakeId: intake.id,
      office: intake.officeSought,
      timeline: intake.timeline,
      teamSize: intake.teamSize,
      budgetRange: intake.budgetRange,
      goals: intake.goals,
      donationPlatform: intake.donationPlatform,
      crmPlatform: intake.crmPlatform,
      emailPlatform: intake.emailPlatform,
      description: intake.notes?.slice(0, 4000) ?? null,
    } as Prisma.InputJsonValue,
    siteDraft: { site: spec.site, theme: spec.theme, chrome: spec.chrome, integrations: spec.integrations } as unknown as Prisma.InputJsonValue,
    pages: {
      create: spec.pages.map((p) => ({
        path: `/${p.slug}`,
        title: p.title,
        content: { sections: p.sections, ...(p.navLabel ? { navLabel: p.navLabel } : {}), ...(p.hideFromNav ? { hideFromNav: true } : {}) } as unknown as Prisma.InputJsonValue,
        seo: (p.description ? { description: p.description } : {}) as Prisma.InputJsonValue,
      })),
    },
    organizationId: intake.organizationId,
    userId: intake.userId,
    status: 'DRAFT' as const,
  };
  for (const slug of slugCandidates(slugify(intake.campaignName) || 'campaign')) {
    if (await isSlugHeld(slug)) continue; // SEO-43
    await releaseExpiredHold(slug);
    try {
      const site = await withinLimit(
        intake.organizationId,
        { limit: 'sites', used: countSites(intake.organizationId), adding: 1 },
        (tx) => tx.website.create({ data: { ...data, slug }, select: { id: true } }),
      );
      if (!site.ok) return { refused: site };
      return { id: site.value.id, created: true };
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') continue;
      throw error;
    }
  }
  throw new Error('Could not allocate a unique slug for the intake site');
}

async function notifyPlatformAdmins(intake: Intake, websiteId: string): Promise<void> {
  const already = await prisma.notification.findFirst({ where: { type: 'INTAKE_SUBMITTED', data: { path: ['intakeId'], equals: intake.id } }, select: { id: true } });
  if (already) return;
  const admins = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'GLOBAL_ADMIN'] }, deletedAt: null }, select: { id: true } });
  await createNotification({
    type: 'INTAKE_SUBMITTED',
    title: `New campaign: ${intake.campaignName}`,
    body: `${intake.campaignName} (${intake.officeSought}) signed up. Timeline ${intake.timeline}, team ${intake.teamSize}, budget ${intake.budgetRange}. A draft site was created.`,
    data: { intakeId: intake.id, organizationId: intake.organizationId, websiteId },
    recipientIds: admins.map((a) => a.id),
  });
}

export async function processIntake(intakeId: string, opts: { now?: Date } = {}): Promise<IntakeOutcome> {
  const now = opts.now ?? new Date();
  const claimed = await claim(intakeId, now);
  if (claimed === 'missing') return { status: 'skipped', reason: 'not found' };
  if (claimed === 'processed') return { status: 'skipped', reason: 'already processed' };
  if (claimed === 'busy') return { status: 'skipped', reason: 'in progress' };

  try {
    const intake = await loadIntake(intakeId);
    if (!intake) return { status: 'skipped', reason: 'not found' };
    const found = await siteFor(intake);
    if ('refused' in found) {
      // A plan our team arranged is changed with our team; a self-serve one on the Billing page.
      // An unreadable plan reads as arranged: "with our team" is never wrong advice.
      const arranged = found.refused.billedThrough
        ? false
        : await entitlements(intake.organizationId)
            .then((ent) => ent.status === 'COMPED' && (!ent.compedUntil || ent.compedUntil > new Date()))
            .catch(() => true);
      await notifyOrgAdmins({
        type: 'ORG_ONBOARDING',
        organizationId: intake.organizationId,
        key: `intake:${intake.id}`,
        title: `We couldn't add a site for ${intake.campaignName}`,
        body: `${found.refused.error} Your brief is saved. To add this campaign, ${
          found.refused.billedThrough
            ? 'the organization that pays for yours would need a larger plan'
            : arranged
              ? 'an owner of your organization can arrange a larger plan with our team'
              : 'an owner of your organization can choose a larger plan on your Billing page'
        }, or remove a site you no longer need and submit it again.`,
        actionPath: `/tenant/${intake.organizationId}/settings/billing`,
        actionText: 'See plans',
        data: { intakeId: intake.id, reason: found.refused.reason },
      });
      await prisma.getStartedIntake.updateMany({ where: { id: intakeId, status: 'processing' }, data: { status: 'processed' } });
      logger.info('Intake refused by the plan', 'billing', { intakeId, organizationId: intake.organizationId, reason: found.refused.reason });
      return { status: 'refused', reason: found.refused.reason, error: found.refused.error };
    }
    const site = found;
    // PUSH-7: a new draft site: the org's website list and usage. Not the platform's websites page
    // (PUSH-12): an intake follows an unauthenticated sign-up, so `admin:websites` here would let a
    // stranger reload every open admin websites list; it finds the draft on its own poll.
    // Not awaited: the workflow step awaits publishesSettled().
    if (site.created) publishTracked(topics.org(intake.organizationId).websites, topics.org(intake.organizationId).usage);

    const { valid, invalid } = sortInvites(intake.teamInvites, intake.user.email);
    const added: string[] = [];
    const invited: string[] = [];
    for (const email of valid) {
      const r = await createOrgInvite({ organizationId: intake.organizationId, email, role: 'MEMBER', invitedByUserId: intake.userId });
      (r.invite.status === 'ACCEPTED' ? added : invited).push(email);
    }
    if (added.length || invited.length) publishTracked(topics.org(intake.organizationId).team);

    const lines = [
      `Your draft site for ${intake.campaignName} is ready to work on. Add your candidate's photo and details, connect your fundraising page, then build it: we write the first version from the brief you uploaded.`,
    ];
    // BILL-7, B14: an org on Free (where new ones start), or without a paid plan once payment is
    // enforced, cannot build. Say so up front, rather than at the first refused build. A failed
    // check only drops the sentence.
    const needsPlan = await entitlements(intake.organizationId)
      .then((ent) => (onFreePlan(ent) ? 'free' : ent.enforce && ent.standing === 'lapsed' ? 'lapsed' : null))
      .catch(() => null);
    if (needsPlan === 'free') {
      lines.push('You’re on the Free plan, for drafts: work on your site as much as you like. To build and publish it, choose a plan on your Billing page (Settings → Billing).');
    } else if (needsPlan) {
      lines.push('Choose a plan on your Billing page (Settings → Billing) before your first build. Your draft site is free to work on until then.');
    }
    if (added.length) lines.push(`Added to your team: ${added.join(', ')}.`);
    if (invited.length) lines.push(`Invited by email (the link works for 7 days; resend it from Team settings): ${invited.join(', ')}.`);
    if (invalid.length) lines.push(`We could not invite these, because they are not email addresses: ${invalid.join(', ')}. Invite them from Team settings.`);
    await notifyOrgAdmins({
      type: 'ORG_ONBOARDING',
      organizationId: intake.organizationId,
      key: `intake:${intake.id}`,
      title: `Welcome to CampaignSites, ${intake.campaignName}`,
      body: lines.join(' '),
      actionPath: `/tenant/${intake.organizationId}/websites/${site.id}`,
      actionText: 'Open your site',
      data: { intakeId: intake.id, websiteId: site.id },
    });
    await notifyPlatformAdmins(intake, site.id);

    await prisma.getStartedIntake.updateMany({ where: { id: intakeId, status: 'processing' }, data: { status: 'processed' } });
    return { status: 'processed', websiteId: site.id, created: site.created, added, invited, invalid };
  } catch (error) {
    await prisma.getStartedIntake.updateMany({ where: { id: intakeId, status: 'processing' }, data: { status: 'failed' } }).catch(() => undefined);
    throw error;
  }
}

/** Intakes the sweep picks up: never processed (the start failed) or failed, from the last week. */
export async function retryIntakes(opts: { now?: Date; limit?: number } = {}): Promise<{ processed: number; failed: number }> {
  const now = opts.now ?? new Date();
  const due = await prisma.getStartedIntake.findMany({
    where: {
      OR: [
        { status: { in: ['submitted', 'failed'] }, updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
        { status: 'processing', updatedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
      ],
      createdAt: { gt: new Date(now.getTime() - 7 * 86_400_000) },
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: opts.limit ?? 10,
  });
  let processed = 0;
  let failed = 0;
  for (const { id } of due) {
    try {
      if ((await processIntake(id, { now })).status === 'processed') processed += 1;
    } catch (error) {
      failed += 1;
      logger.error('Intake processing failed', 'intake', error, { intakeId: id });
    }
  }
  return { processed, failed };
}

/** Called after the form is saved. Never throws: the hourly sweep retries what did not start. */
export async function startIntakeProcessing(intakeId: string): Promise<boolean> {
  try {
    await start(processIntakeRun, [{ intakeId }]);
    return true;
  } catch (error) {
    logger.error('Could not start intake processing', 'intake', error, { intakeId });
    return false;
  }
}
