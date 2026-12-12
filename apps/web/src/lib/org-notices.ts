import type { NotificationEventType } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { createNotification } from '@/lib/notifications';
import { emailService } from '@/lib/email-service';
import { ensureNotificationTemplate, platformDomain } from '@/lib/build-notifications';

/**
 * M3: a notice to an org's owners and admins, in the app and by email, sent
 * at most once per `key`. Domain problems (PW-304), cleanup reminders
 * (PW-308) and intake results (PW-306) use it.
 */
export interface OrgNotice {
  type: NotificationEventType;
  organizationId: string;
  /** Sent once per key: the same key again is a no-op. */
  key: string;
  title: string;
  body: string;
  /** Path in the dashboard, e.g. /tenant/<org>/websites/<site>. */
  actionPath: string;
  actionText: string;
  data?: Record<string, unknown>;
  /** Who hears: owners and admins unless given (BILL-15: billing notices go to owners, who can act on them). */
  roles?: Array<'OWNER' | 'ADMIN'>;
}

export async function notifyOrgAdmins(notice: OrgNotice): Promise<{ sent: boolean; emailed: number }> {
  const already = await prisma.notification.findFirst({
    where: { type: notice.type, orgId: notice.organizationId, data: { path: ['noticeKey'], equals: notice.key } },
    select: { id: true },
  });
  if (already) return { sent: false, emailed: 0 };

  const members = await prisma.organizationMember.findMany({
    where: { organizationId: notice.organizationId, role: { in: notice.roles ?? ['OWNER', 'ADMIN'] } },
    select: { userId: true, user: { select: { email: true, notificationSettings: { select: { disabledTypes: true } } } } },
  });
  const recipients = members.filter((m) => !(m.user.notificationSettings?.disabledTypes ?? []).includes(notice.type));
  if (!recipients.length) return { sent: false, emailed: 0 };

  await createNotification({
    type: notice.type,
    title: notice.title,
    body: notice.body,
    data: { ...(notice.data ?? {}), noticeKey: notice.key },
    recipientIds: recipients.map((r) => r.userId),
    orgId: notice.organizationId,
  });

  let emailed = 0;
  try {
    await ensureNotificationTemplate();
  } catch (error) {
    logger.warn('Could not install the notification email template', 'org-notices', { error: error instanceof Error ? error.message : String(error) });
    return { sent: true, emailed };
  }
  for (const r of recipients) {
    if (!r.user.email) continue;
    try {
      await emailService.send({
        templateKey: 'notification',
        recipient: r.user.email,
        variables: { title: notice.title, message: notice.body, actionUrl: `https://${platformDomain()}${notice.actionPath}`, actionText: notice.actionText },
      });
      emailed++;
    } catch (error) {
      logger.warn('Could not email an org notice', 'org-notices', { key: notice.key, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { sent: true, emailed };
}
