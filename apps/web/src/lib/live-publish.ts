import 'server-only';
import { waitUntil } from '@vercel/functions';
import { prisma } from './database';
import { accessChanged, liveBusOn, publishChange, sessionEnded } from './live-bus';
import { additionTopics, topics } from './live-topics';

/**
 * PUSH-5 (P5): publishing from where a write commits. Each call never throws or
 * rejects. A route doesn't wait: the publish runs on, kept alive by `waitUntil`.
 * Code that runs in a workflow step awaits the promise (at most about 2.25 s),
 * since a step may have nothing keeping its instance up once it returns.
 */

function keepAlive(p: Promise<unknown>): Promise<void> {
  const safe = p.then(
    () => undefined,
    () => undefined,
  );
  try {
    waitUntil(safe);
  } catch {
    // Outside a request: it runs on its own.
  }
  return safe;
}

/** After a write commits: the topics it touched, from `topics` in lib/live-topics. */
export function publishSoon(...list: string[]): Promise<void> {
  return keepAlive(publishChange(...list));
}

/**
 * PUSH-12: `admin:security` when one of these roles is a platform admin's (ADMIN, GLOBAL_ADMIN):
 * the security and passkey lists show only them. Pass the role before and after a change.
 */
export function securityFor(...roles: (string | null | undefined)[]): string[] {
  return roles.some((r) => r === 'ADMIN' || r === 'GLOBAL_ADMIN') ? [topics.admin.security] : [];
}

/** An addition changed (any status, its preview, its approval): its page, its website's list, the platform queue. */
export function additionChanged(additionId: string, websiteId?: string | null): Promise<void> {
  return keepAlive(
    (async () => {
      const site =
        websiteId ??
        (await prisma.additionRequest.findUnique({ where: { id: additionId }, select: { websiteId: true } }).catch(() => null))?.websiteId ??
        null;
      await publishChange(...additionTopics(additionId, site));
    })(),
  );
}

/*
 * PUSH-8: access that ends or shrinks closes sockets at once, after the write commits and only
 * when something changed. A socket that hears `control:session-ended:<its session>` closes with
 * 4401 and its client stops; one that hears `control:access-changed:<its person>` closes with
 * 4403, and its client asks for a new ticket, which is checked afresh (401 if the person can no
 * longer sign in, else a grant for what they have now). The socket's `listening` set goes with it,
 * so nothing needs pruning.
 */

/** The most people one change re-tickets at once (a role's holders). Past it, each screen's own checks still hold. */
export const ACCESS_FANOUT_LIMIT = 5_000;

/** A session ended (sign-out, a phone signed out): its sockets close (4401). Key from `webSessionKey` or `deviceSessionKey`. */
export function endSession(sessionKey: string | null | undefined): Promise<void> {
  if (!sessionKey) return Promise.resolve();
  return keepAlive(sessionEnded(sessionKey));
}

/** These people's access ended or shrank: each one's sockets close (4403) and ask again. */
export function accessChangedSoon(...userIds: (string | null | undefined)[]): Promise<void> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return Promise.resolve();
  return keepAlive(Promise.all(ids.map((id) => accessChanged(id))));
}

/**
 * The people holding a system admin role, for `accessChangedSoon`: read before the role is
 * deleted (its assignments go with it), or after its permissions change. Bounded; never throws
 * (empty without a bus, or when the lookup fails).
 */
export async function adminRoleHolderIds(roleId: string): Promise<string[]> {
  if (!liveBusOn()) return [];
  try {
    const admins = await prisma.systemAdmin.findMany({
      where: { isActive: true, roleAssignments: { some: { roleId } } },
      select: { userId: true },
      take: ACCESS_FANOUT_LIMIT,
    });
    return admins.map((a) => a.userId);
  } catch {
    return [];
  }
}

/** A system admin role's permissions changed: each active holder's sockets ask again. The lookup runs after the response. */
export function roleHoldersAccessChanged(roleId: string): Promise<void> {
  if (!liveBusOn()) return Promise.resolve();
  return keepAlive(
    (async () => {
      const ids = await adminRoleHolderIds(roleId);
      await Promise.all(ids.map((id) => accessChanged(id)));
    })(),
  );
}
