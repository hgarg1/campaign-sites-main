/**
 * Push to the mobile app (MOB-6), through Expo's push service.
 *
 * Only the types in PUSH_TYPES are pushed: website events and governance votes
 * (the plan's phase 1), and a campaign's own site additions (ADD-16), whose
 * text is about the campaign's own work. Account and admin notices (member
 * emails, intake budgets, platform staff's additions queue) stay in the
 * portal, off lock screens. A notice whose body quotes someone's free-text
 * note gives a pushBody without it (lib/notifications).
 *
 * A notification is pushed to each of the recipient's phones whose app session
 * is still valid, by the same rules lib/session-auth applies to every request
 * (liveDevice): not signed out, not expired, the account not suspended or
 * deleted, no password change since it signed in, and signed in with a passkey
 * if the account now requires one. At most MAX_DEVICES_PER_USER phones each,
 * the newest. A phone must have registered a push token
 * (PUT /api/mobile/push-token). Expo answers each push with a ticket:
 *   - an error ticket saying DeviceNotRegistered means the app was uninstalled
 *     or its token is dead: the token is cleared at once;
 *   - an ok ticket is kept (PushTicket). Its receipt, ready about 15 minutes
 *     later, can still say DeviceNotRegistered; the hourly hygiene sweep reads
 *     the receipts (checkPushReceipts) and clears those tokens too.
 * A token is only cleared while it is still the device's token, so one the app
 * registered again since is kept.
 *
 * Pushing never fails the caller: a notification is already recorded when it
 * is pushed, and problems are logged. Off when external services are off.
 * EXPO_ACCESS_TOKEN is needed only if push security is turned on in Expo.
 */

import { Expo, type ExpoPushMessage, type ExpoPushTicket } from 'expo-server-sdk';
import { NotificationEventType, type Prisma } from '@prisma/client';
import { prisma } from './database';
import { logger } from './logger';
import { isExternalServicesEnabled } from './runtime-config';
import { sessionMaxAgeSeconds } from './security-config';

let client: Expo | null = null;
function expo(): Expo {
  client ??= new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN || undefined });
  return client;
}

/** Test seam: replace the Expo client. */
export function setExpoClientForTests(fake: Expo | null) {
  client = fake;
}

const MAX_TOKEN = 255;

/** An Expo push token the app may register: ExponentPushToken[…] or ExpoPushToken[…]. */
export function isPushToken(token: unknown): token is string {
  return typeof token === 'string' && token.length <= MAX_TOKEN && Expo.isExpoPushToken(token);
}

/** The notification types pushed to phones. */
export const PUSH_TYPES: ReadonlySet<NotificationEventType> = new Set<NotificationEventType>([
  NotificationEventType.WEBSITE_PUBLISHED,
  NotificationEventType.WEBSITE_BUILD_FAILED,
  NotificationEventType.WEBSITE_APPROVAL_REQUESTED,
  NotificationEventType.WEBSITE_DOMAIN_LIVE,
  NotificationEventType.WEBSITE_DOMAIN_PROBLEM,
  NotificationEventType.GOVERNANCE_VOTE_REQUESTED,
  NotificationEventType.GOVERNANCE_PROPOSAL_APPROVED,
  NotificationEventType.GOVERNANCE_PROPOSAL_REJECTED,
  NotificationEventType.GOVERNANCE_PROPOSAL_EXPIRED,
  NotificationEventType.ADDITION_PREVIEW_READY,
  NotificationEventType.ADDITION_APPROVAL_REQUESTED,
  NotificationEventType.ADDITION_UPDATED,
  NotificationEventType.ADDITION_LIVE,
]);

export const MAX_DEVICES_PER_USER = 10;

/** What liveDevice needs about a device and its owner. */
export const LIVE_DEVICE_SELECT = {
  id: true,
  userId: true,
  pushToken: true,
  createdAt: true,
  revokedAt: true,
  signInMethod: true,
  user: {
    select: {
      deletedAt: true,
      suspendedAt: true,
      passwordChangedAt: true,
      requirePasskey: true,
      _count: { select: { passkeyCredentials: { where: { revokedAt: null } } } },
    },
  },
} satisfies Prisma.MobileDeviceSelect;

export type DeviceWithOwner = Prisma.MobileDeviceGetPayload<{ select: typeof LIVE_DEVICE_SELECT }>;

/**
 * Whether a phone's app session is still valid: lib/session-auth's rules,
 * applied to the device row (its session was issued when it was created).
 */
export function liveDevice(device: DeviceWithOwner, maxAgeSeconds: number, now = new Date()): boolean {
  const { user } = device;
  if (device.revokedAt || user.deletedAt || user.suspendedAt) return false;
  if (now.getTime() - device.createdAt.getTime() > maxAgeSeconds * 1000) return false;
  if (user.passwordChangedAt && device.createdAt < user.passwordChangedAt) return false;
  if (user.requirePasskey && device.signInMethod !== 'passkey' && user._count.passkeyCredentials > 0) return false;
  return true;
}

export type PushMessage = { title: string; body: string; data?: Record<string, unknown> };
export type PushResult = { sent: number; failed: number; cleared: number };

const NONE: PushResult = { sent: 0, failed: 0, cleared: 0 };
// Expo refuses a push over 4 KiB; titles and bodies are cut well before that,
// and data the app does not need to land on the item is dropped if large.
const MAX_TITLE = 120;
const MAX_BODY = 400;
const MAX_DATA = 1500;

function cut(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function payloadData(data: Record<string, unknown> | undefined) {
  if (!data) return undefined;
  if (JSON.stringify(data).length <= MAX_DATA) return data;
  const { type, orgId, websiteId, proposalId, runId } = data;
  return Object.fromEntries(Object.entries({ type, orgId, websiteId, proposalId, runId }).filter(([, v]) => v !== undefined));
}

type Target = { id: string; pushToken: string };

async function clearDeadTokens(targets: Target[]): Promise<number> {
  if (targets.length === 0) return 0;
  const result = await prisma.mobileDevice.updateMany({
    where: { OR: targets.map((t) => ({ id: t.id, pushToken: t.pushToken })) },
    data: { pushToken: null },
  });
  return result.count;
}

function isDead(ticket: { status: string; details?: { error?: string } }) {
  return ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered';
}

/** Push one message to each signed-in phone of these users that registered for push. */
export async function pushToUsers(userIds: string[], message: PushMessage, now = new Date()): Promise<PushResult> {
  if (userIds.length === 0 || !isExternalServicesEnabled()) return NONE;
  const maxAge = await sessionMaxAgeSeconds();
  const devices = await prisma.mobileDevice.findMany({
    where: {
      userId: { in: userIds },
      revokedAt: null,
      pushToken: { not: null },
      createdAt: { gt: new Date(now.getTime() - maxAge * 1000) },
      user: { deletedAt: null, suspendedAt: null },
    },
    orderBy: { createdAt: 'desc' },
    select: LIVE_DEVICE_SELECT,
  });
  const perUser = new Map<string, number>();
  const targets: Target[] = [];
  for (const device of devices) {
    if (!isPushToken(device.pushToken) || !liveDevice(device, maxAge, now)) continue;
    const count = perUser.get(device.userId) ?? 0;
    if (count >= MAX_DEVICES_PER_USER) continue;
    perUser.set(device.userId, count + 1);
    targets.push({ id: device.id, pushToken: device.pushToken });
  }
  if (targets.length === 0) return NONE;

  const base = { title: cut(message.title, MAX_TITLE), body: cut(message.body, MAX_BODY), data: payloadData(message.data) };
  const messages: ExpoPushMessage[] = targets.map((t) => ({ ...base, to: t.pushToken, sound: 'default', priority: 'high' }));

  // One message per target, so tickets line up with targets in order.
  const tickets: (ExpoPushTicket | null)[] = [];
  for (const chunk of expo().chunkPushNotifications(messages)) {
    try {
      tickets.push(...(await expo().sendPushNotificationsAsync(chunk)));
    } catch (error) {
      logger.warn('Expo refused a batch of pushes', 'push', { count: chunk.length, error: error instanceof Error ? error.message : String(error) });
      tickets.push(...chunk.map(() => null));
    }
  }

  const accepted: { id: string; deviceId: string; pushToken: string }[] = [];
  const dead: Target[] = [];
  let failed = 0;
  tickets.forEach((ticket, i) => {
    const target = targets[i];
    if (!ticket || !target) return void failed++;
    if (ticket.status === 'ok') accepted.push({ id: ticket.id, deviceId: target.id, pushToken: target.pushToken });
    else {
      failed++;
      if (isDead(ticket)) dead.push(target);
      else logger.warn('Expo did not accept a push', 'push', { deviceId: target.id, error: ticket.details?.error ?? ticket.message });
    }
  });

  const cleared = await clearDeadTokens(dead);
  if (accepted.length > 0) await prisma.pushTicket.createMany({ data: accepted, skipDuplicates: true });
  return { sent: accepted.length, failed, cleared };
}

const RECEIPT_READY_MS = 15 * 60_000;
// Expo keeps receipts for about a day; a ticket older than that has nothing left to read.
const RECEIPT_GONE_MS = 24 * 3600_000;
const RECEIPTS_PER_SWEEP = 3000;

/** Read the receipts of pushes sent at least 15 minutes ago, clear dead tokens, and forget the tickets. */
export async function checkPushReceipts({ now = new Date() }: { now?: Date } = {}): Promise<Record<string, number>> {
  const expired = await prisma.pushTicket.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - RECEIPT_GONE_MS) } } });
  if (!isExternalServicesEnabled()) return { checked: 0, cleared: 0, expired: expired.count };

  const ready = await prisma.pushTicket.findMany({
    where: { createdAt: { lt: new Date(now.getTime() - RECEIPT_READY_MS) } },
    orderBy: { createdAt: 'asc' },
    take: RECEIPTS_PER_SWEEP,
    select: { id: true, deviceId: true, pushToken: true },
  });
  if (ready.length === 0) return { checked: 0, cleared: 0, expired: expired.count };

  const byId = new Map(ready.map((t) => [t.id, t]));
  const read: string[] = [];
  const dead: Target[] = [];
  for (const ids of expo().chunkPushNotificationReceiptIds(ready.map((t) => t.id))) {
    try {
      const receipts = await expo().getPushNotificationReceiptsAsync(ids);
      for (const id of ids) {
        // No receipt yet: try again next sweep (until the ticket expires).
        const receipt = receipts[id];
        if (!receipt) continue;
        read.push(id);
        const ticket = byId.get(id);
        if (ticket && isDead(receipt)) dead.push({ id: ticket.deviceId, pushToken: ticket.pushToken });
      }
    } catch (error) {
      logger.warn('Could not read push receipts', 'push', { count: ids.length, error: error instanceof Error ? error.message : String(error) });
    }
  }

  const cleared = await clearDeadTokens(dead);
  if (read.length > 0) await prisma.pushTicket.deleteMany({ where: { id: { in: read } } });
  return { checked: read.length, cleared, expired: expired.count };
}
