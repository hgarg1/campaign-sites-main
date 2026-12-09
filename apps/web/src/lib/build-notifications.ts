/**
 * PW-210: tell the campaign how its build ended.
 *
 *   - live:   WEBSITE_PUBLISHED, with the site's address
 *   - failed: WEBSITE_BUILD_FAILED, with the reason
 *   - held, or cancelled: nothing (a held release is for PW-209's approvers;
 *     a cancel was the user's own action)
 *
 * Recipients are the org's owners and admins plus whoever started the run if
 * they are a member, minus anyone who turned that notification type off. Each
 * gets an in-app notification and an email. Sending is once per run: a retried
 * step finds the run's notification and stops. Email failures are logged, not
 * thrown: email being down must not fail a build that already finished.
 *
 * Emails use the `notification` template. Nothing seeds templates, so the
 * built-in definition is installed the first time it is needed; a row that
 * already exists (an admin may have edited it) is left as it is. Its
 * `priority` colouring needs an `eq` helper the email service does not
 * register, so no priority is passed and the default colour is used.
 */
import { NotificationEventType } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { createNotification } from '@/lib/notifications';
import { emailService } from '@/lib/email-service';
import { notificationTemplate } from '@/lib/email-templates/templates';
import { platformDomain, platformSiteHost } from '@/lib/site-address';

export type NotifiableOutcome =
  | { ok: true; releaseId: string; live: boolean; held?: string }
  | { ok: false; error: string };

/** Once per run's notice: a cheap no-op once the row exists. */
export async function ensureNotificationTemplate(): Promise<void> {
  await prisma.emailTemplate.upsert({
    where: { key: notificationTemplate.key },
    update: {},
    create: {
      key: notificationTemplate.key,
      name: notificationTemplate.name,
      category: notificationTemplate.category,
      subject: notificationTemplate.subject,
      htmlContent: notificationTemplate.htmlContent,
      textContent: notificationTemplate.textContent,
      variables: notificationTemplate.variables,
      requiredVars: notificationTemplate.requiredVars,
    },
  });
}

/** Re-exported: many modules import it from here. */
export { platformDomain };

export async function notifyRunOutcome(input: {
  websiteId: string;
  organizationId: string;
  runId: string;
  actorUserId: string;
  outcome: NotifiableOutcome;
}): Promise<{ sent: number; type: NotificationEventType | null }> {
  const { outcome } = input;
  const type = outcome.ok ? (outcome.live ? NotificationEventType.WEBSITE_PUBLISHED : null) : NotificationEventType.WEBSITE_BUILD_FAILED;
  if (!type) return { sent: 0, type: null };

  const already = await prisma.notification.findFirst({
    where: { type, orgId: input.organizationId, data: { path: ['runId'], equals: input.runId } },
    select: { id: true },
  });
  if (already) return { sent: 0, type };

  const site = await prisma.website.findUnique({
    where: { id: input.websiteId },
    select: {
      name: true,
      slug: true,
      domains: { where: { status: 'ACTIVE', isPrimary: true }, select: { hostname: true }, take: 1 },
      // SEO-12: one published release means this run launched the site.
      _count: { select: { releases: { where: { publishedAt: { not: null } } } } },
    },
  });
  if (!site) return { sent: 0, type };

  const members = await prisma.organizationMember.findMany({
    where: {
      organizationId: input.organizationId,
      OR: [{ role: { in: ['OWNER', 'ADMIN'] } }, { userId: input.actorUserId }],
    },
    select: { userId: true, user: { select: { email: true, notificationSettings: { select: { disabledTypes: true } } } } },
  });
  const recipients = members.filter((m) => !(m.user.notificationSettings?.disabledTypes ?? []).includes(type));
  if (recipients.length === 0) return { sent: 0, type };

  const siteUrl = `https://${site.domains[0]?.hostname ?? platformSiteHost(site.slug)}`;
  const dashboardUrl = `https://${platformDomain()}/tenant/${input.organizationId}/websites/${input.websiteId}`;
  const launched = outcome.ok && site._count?.releases === 1;
  const message = !outcome.ok
    ? { title: `The build of ${site.name} failed`, body: `The build of ${site.name} failed: ${outcome.error}` }
    : launched
      ? {
          title: `${site.name} is live`,
          body: `${site.name} is live at ${siteUrl}. A few things only you can do will help people find it when they search for the candidate: your launch checklist lists them.`,
        }
      : { title: `${site.name} is live`, body: `The new version of ${site.name} is live at ${siteUrl}.` };

  await createNotification({
    type,
    title: message.title,
    body: message.body,
    data: { runId: input.runId, websiteId: input.websiteId, ...(outcome.ok ? { releaseId: outcome.releaseId, siteUrl } : {}) },
    recipientIds: recipients.map((r) => r.userId),
    orgId: input.organizationId,
    actorId: input.actorUserId,
  });

  let sent = 0;
  let templateOk = true;
  try {
    await ensureNotificationTemplate();
  } catch (error) {
    templateOk = false;
    logger.warn('Could not install the notification email template', 'provisioning', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  for (const r of templateOk ? recipients : []) {
    if (!r.user.email) continue;
    try {
      await emailService.send({
        templateKey: 'notification',
        recipient: r.user.email,
        variables: {
          title: message.title,
          message: message.body,
          actionUrl: launched ? `${dashboardUrl}/launch` : dashboardUrl,
          actionText: launched ? 'Open your launch checklist' : outcome.ok ? 'View the site' : 'See what went wrong',
        },
      });
      sent++;
    } catch (error) {
      logger.warn('Could not email a build notification', 'provisioning', {
        websiteId: input.websiteId,
        runId: input.runId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { sent, type };
}
