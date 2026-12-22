import { prisma } from './database';
import { Prisma, NotificationEventType } from '@prisma/client';
import { logger } from './logger';
import { PUSH_TYPES, pushToUsers } from './push';
import { topics } from './live-topics';
import { publishTracked } from '@/lib/live-tracked';

/** How long a notification waits on Expo before carrying on; the push itself still finishes. */
const PUSH_WAIT_MS = 8000;

const SYSTEM_TYPES = new Set<NotificationEventType>([
  NotificationEventType.USER_CREATED,
  NotificationEventType.USER_ROLE_CHANGED,
  NotificationEventType.USER_DEACTIVATED,
  NotificationEventType.POLICY_ASSIGNED,
  NotificationEventType.POLICY_REVOKED,
  NotificationEventType.SECURITY_ALERT,
  NotificationEventType.SYSTEM_ANNOUNCEMENT,
  NotificationEventType.INTAKE_SUBMITTED,
  NotificationEventType.SITE_IDENTITY_REVIEW,
  // ADD-15: site additions that need platform staff.
  NotificationEventType.ADDITION_NEEDS_COMPONENT,
  NotificationEventType.ADDITION_ESCALATED,
  NotificationEventType.ADDITION_SIGNOFF_REQUESTED,
  // BILL-12: Stripe events that need a platform admin.
  NotificationEventType.BILLING_ALERT,
]);

export interface CreateNotificationOpts {
  type: NotificationEventType;
  title: string;
  body: string;
  /** What a phone's lock screen shows instead of body, when body quotes a note someone wrote. */
  pushBody?: string;
  data?: Record<string, unknown>;
  recipientIds: string[];
  orgId?: string;
  actorId?: string;
}

/**
 * Creates notifications for eligible recipients, respecting RBAC rules and
 * per-user preferences:
 *   - a type the user turned off is neither recorded nor pushed;
 *   - in-app off: the notification is recorded already read, so it is listed
 *     but never raises the unread count. It is still recorded, because it is
 *     what senders check so a notice is not sent twice, and what a push opens;
 *   - push on (the default), for the types in PUSH_TYPES: it is also pushed to
 *     the user's phones signed in to the app (lib/push). Pushing never fails
 *     the notification, and never holds it up for more than PUSH_WAIT_MS.
 */
export async function createNotification(opts: CreateNotificationOpts): Promise<void> {
  if (opts.recipientIds.length === 0) return;

  const isSystemType = SYSTEM_TYPES.has(opts.type);

  // Fetch recipient eligibility data in a single query
  const users = await prisma.user.findMany({
    where: { id: { in: opts.recipientIds } },
    select: {
      id: true,
      role: true,
      organizations: opts.orgId
        ? { where: { organizationId: opts.orgId }, select: { id: true } }
        : false,
      notificationSettings: {
        select: { disabledTypes: true, inApp: true, push: true },
      },
    },
  });

  const eligible: { id: string; inApp: boolean; push: boolean }[] = [];
  for (const user of users) {
    // RBAC: system types only go to admins
    if (isSystemType && user.role !== 'ADMIN' && user.role !== 'GLOBAL_ADMIN') continue;

    // RBAC: org types only go to org members
    if (!isSystemType && opts.orgId) {
      const orgMembers = user.organizations as { id: string }[];
      if (!orgMembers || orgMembers.length === 0) continue;
    }

    // Respect per-user disabled type preferences
    const disabled = user.notificationSettings?.disabledTypes ?? [];
    if (disabled.includes(opts.type)) continue;

    eligible.push({
      id: user.id,
      inApp: user.notificationSettings?.inApp ?? true,
      push: user.notificationSettings?.push ?? true,
    });
  }

  if (eligible.length === 0) return;

  const now = new Date();
  const created = await prisma.notification.createMany({
    data: eligible.map(({ id: recipientId, inApp }) => ({
      type: opts.type,
      title: opts.title,
      body: opts.body,
      data: opts.data ? (opts.data as Prisma.InputJsonValue) : Prisma.JsonNull,
      recipientId,
      orgId: opts.orgId,
      actorId: opts.actorId,
      readAt: inApp ? null : now,
    })),
    skipDuplicates: true,
  });

  // PUSH-7: each recipient's bell and list hear it. Not awaited, so a route that notifies doesn't
  // wait for it; a workflow step that notifies awaits `publishesSettled()` before it returns.
  if ((created?.count ?? 0) > 0) void publishTracked(...eligible.map((r) => topics.user(r.id).notifications));

  if (!PUSH_TYPES.has(opts.type)) return;
  const pushTo = eligible.filter((r) => r.push).map((r) => r.id);
  if (pushTo.length === 0) return;
  const pushing = pushToUsers(pushTo, {
    title: opts.title,
    body: opts.pushBody ?? opts.body,
    // What the app needs to open the item the notification is about.
    data: { ...(opts.data ?? {}), type: opts.type, ...(opts.orgId ? { orgId: opts.orgId } : {}) },
  }).catch((error) => {
    logger.warn('Could not push a notification', 'push', { type: opts.type, error: error instanceof Error ? error.message : String(error) });
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([pushing, new Promise<void>((resolve) => (timer = setTimeout(resolve, PUSH_WAIT_MS)))]);
  clearTimeout(timer);
}

/**
 * Send a system notification to all ADMIN and GLOBAL_ADMIN users.
 */
export async function notifyAdmins(
  opts: Omit<CreateNotificationOpts, 'recipientIds'>
): Promise<void> {
  const admins = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'GLOBAL_ADMIN'] } },
    select: { id: true },
  });
  if (admins.length === 0) return;
  await createNotification({ ...opts, recipientIds: admins.map((u) => u.id) });
}

/**
 * Send an org notification to all members of an org, optionally filtered by role.
 */
export async function notifyOrgMembers(
  orgId: string,
  opts: Omit<CreateNotificationOpts, 'recipientIds'>,
  roles?: string[]
): Promise<void> {
  const where: Record<string, unknown> = { organizationId: orgId };
  if (roles && roles.length > 0) {
    where.role = { in: roles };
  }
  const members = await prisma.organizationMember.findMany({
    where,
    select: { userId: true },
  });
  if (members.length === 0) return;
  await createNotification({
    ...opts,
    orgId,
    recipientIds: members.map((m) => m.userId),
  });
}

/**
 * ADD-15: the platform staff who hold `claim` and can open the admin portal
 * (an active SystemAdmin whose account can sign in, with the portal's role).
 * Claims are resolved as requireAdmin resolves them, so a notice goes to
 * exactly the people who could act on it.
 */
export async function systemAdminsWithClaim(claim: string): Promise<string[]> {
  const admins = await prisma.systemAdmin.findMany({
    where: { isActive: true },
    select: { userId: true },
  });
  if (admins.length === 0) return [];
  // Loaded here: rbac uses React's request cache, which only the server runtime has.
  const { checkResolved, resolveSystemAdminPermissions } = await import('./rbac');
  const users = await prisma.user.findMany({
    where: { id: { in: admins.map((a) => a.userId) }, role: 'GLOBAL_ADMIN', suspendedAt: null, deletedAt: null },
    select: { id: true },
  });
  const out: string[] = [];
  for (const u of users) {
    try {
      if (checkResolved(await resolveSystemAdminPermissions(u.id), claim)) out.push(u.id);
    } catch (error) {
      logger.warn('Could not resolve an admin\'s claims for a notice', 'notifications', { userId: u.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

/**
 * Notifies the staff holding `claim`, once per `dedupeKey` (a retried step or
 * a second sweep does not notify twice).
 */
export async function notifyStaffWithClaim(
  claim: string,
  dedupeKey: string,
  opts: Omit<CreateNotificationOpts, 'recipientIds' | 'orgId'>,
): Promise<string[]> {
  const already = await prisma.notification.findFirst({
    where: { type: opts.type, data: { path: ['dedupeKey'], equals: dedupeKey } },
    select: { id: true },
  });
  if (already) return [];
  const recipientIds = await systemAdminsWithClaim(claim);
  if (recipientIds.length === 0) return [];
  await createNotification({ ...opts, data: { ...(opts.data ?? {}), dedupeKey }, recipientIds });
  return recipientIds;
}
