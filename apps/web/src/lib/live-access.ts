import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { liveCommands, liveKey, within } from './live-redis';
import { prisma } from './database';
import { getAccessibleOrgIds } from './cross-org-auth';
import { logger } from './logger';
import { readMobileAdminAccess } from './mobile-admin';
import { getRequestSession, readSessionToken } from './request-session';
import { resolveSystemAdminPermissions } from './rbac';
import { getSessionUser } from './session-auth';
import { isTopic, topics } from './live-topics';

/**
 * PUSH-3 (docs/LIVE_PUSH_PLAN.md, P4): who may hear which topics.
 *
 * A person asks for a ticket under their session (the web's cookie or the
 * app's bearer token). The ticket names them, their session and what they may
 * hear, lasts 60 s and opens one socket once. The socket is never opened with
 * a session token, so none sits in a URL or a log.
 *
 * What they may hear:
 *  - their own topics (`notifications`, `profile`, `devices`), delivered from `user:<their id>:…`;
 *  - `org:<id>` and below for each organization they may read (their memberships, and everything
 *    below the ones they administer: getAccessibleOrgIds), `site:<id>` and below for those
 *    organizations' websites, and `addition:<id>` for those organizations' additions;
 *  - with the admin portal (`admin:*`, every `org:`, `site:` and `addition:`): on the web, a
 *    GLOBAL_ADMIN holding a claim, as the portal's layout admits; in the app, only a session the
 *    admin workspace admits (its access claim and a live passkey), as requireMobileAdmin does;
 *  - never a `control:` or `user:` topic by name.
 *
 * A topic says only that something changed. Each screen reloads through its own routes, under
 * their own claims, so hearing one reveals nothing a person couldn't already read.
 */

export const TICKET_TTL_SECONDS = 60;
export const TICKETS_PER_MINUTE = 30;
export const MAX_TOPICS_PER_SOCKET = 200;
const TICKET_ID = /^[A-Za-z0-9_-]{32}$/;

export type LiveGrant = {
  userId: string;
  /** Names the session for `control:session-ended:<key>`: the app's device, or a hash of the web's token. */
  sessionKey: string;
  admin: boolean;
  orgIds: string[];
  siteIds: string[];
};

/** Where tickets and the per-session count live: Redis, or memory in tests. */
export interface TicketStore {
  put(id: string, value: string, ttlSeconds: number): Promise<void>;
  /** Read and delete at once (GETDEL): a ticket opens one socket. */
  take(id: string): Promise<string | null>;
  /** Count one more in this window, and say how many there have been. */
  count(key: string, windowSeconds: number): Promise<number>;
}

function redisStore(url: string): TicketStore {
  // The instance's shared command client (lib/live-redis); each command answers within 2 s or fails.
  return {
    async put(id, value, ttl) {
      await within((await liveCommands(url)).set(liveKey(`live:ticket:${id}`), value, { EX: ttl }));
    },
    async take(id) {
      return within((await liveCommands(url)).getDel(liveKey(`live:ticket:${id}`)));
    },
    async count(key, windowSeconds) {
      const k = liveKey(`live:ticket-rate:${key}`);
      // The window and the count together, so a key never outlives its window.
      const [, n] = await within((await liveCommands(url)).multi().set(k, '0', { EX: windowSeconds, NX: true }).incr(k).exec());
      return Number(n);
    },
  };
}

/** For tests: tickets in memory, expiring by the clock. */
export function memoryTicketStore(now: () => number = Date.now): TicketStore {
  const items = new Map<string, { value: string; until: number }>();
  const live = (k: string) => {
    const it = items.get(k);
    if (it && it.until <= now()) items.delete(k);
    return items.get(k);
  };
  return {
    async put(id, value, ttl) {
      items.set(`t:${id}`, { value, until: now() + ttl * 1000 });
    },
    async take(id) {
      const it = live(`t:${id}`);
      items.delete(`t:${id}`);
      return it?.value ?? null;
    },
    async count(key, windowSeconds) {
      const it = live(`c:${key}`);
      const n = (it ? Number(it.value) : 0) + 1;
      items.set(`c:${key}`, { value: String(n), until: it?.until ?? now() + windowSeconds * 1000 });
      return n;
    },
  };
}

let store: TicketStore | null | undefined;
function tickets(): TicketStore | null {
  if (store === undefined) store = process.env.LIVE_REDIS_URL ? redisStore(process.env.LIVE_REDIS_URL) : null;
  return store;
}

/** Tests: use this store (null: no live updates; undefined: from the environment). */
export function setTicketStoreForTests(next: TicketStore | null | undefined): void {
  store = next;
}

/** Whether live updates are on here: without the bus there is nothing to hear. */
export const liveEnabled = () => tickets() !== null;

/** The web session's key: a hash of its token, so a sign-out can name it without the token itself. */
export const webSessionKey = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 32);
/** An app session's key: its device. */
export const deviceSessionKey = (deviceId: string) => `d-${deviceId}`;

export type TicketResult =
  | { ok: true; ticket: string; expiresIn: number }
  | { ok: false; status: 401 | 429 | 503; error: string };

/** Mint a ticket for the request's session, with what it may hear. */
export async function issueTicket(request: Pick<NextRequest, 'cookies' | 'headers'>): Promise<TicketResult> {
  const t = tickets();
  if (!t) return { ok: false, status: 503, error: 'Live updates are off.' };
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return { ok: false, status: 401, error: 'Unauthorized' };
  const user = await getSessionUser(session.userId);
  if (!user) return { ok: false, status: 401, error: 'Unauthorized' };

  let sessionKey: string;
  if (session.channel === 'mobile' && session.deviceId) sessionKey = deviceSessionKey(session.deviceId);
  else {
    const token = await readSessionToken(request);
    if (!token) return { ok: false, status: 401, error: 'Unauthorized' };
    sessionKey = webSessionKey(token);
  }

  if ((await t.count(sessionKey, 60)) > TICKETS_PER_MINUTE) return { ok: false, status: 429, error: 'Too many live connections. Try again in a minute.' };

  let admin = false;
  if (session.channel === 'mobile') {
    const read = await readMobileAdminAccess(request);
    admin = read.kind === 'ok' && read.access === 'granted';
  } else if (user.role === 'GLOBAL_ADMIN') {
    admin = (await resolveSystemAdminPermissions(user.id)).allowedClaims.length > 0;
  }

  const { orgIds, siteIds } = admin ? { orgIds: [], siteIds: [] } : await memberAccess(user.id);
  const grant: LiveGrant = { userId: user.id, sessionKey, admin, orgIds, siteIds };
  const ticket = randomBytes(24).toString('base64url');
  await t.put(ticket, JSON.stringify(grant), TICKET_TTL_SECONDS);
  return { ok: true, ticket, expiresIn: TICKET_TTL_SECONDS };
}

/**
 * Spend a ticket: the grant it carries, once, while it lasts; null for any other ticket;
 * 'unavailable' when the store can't be read (the socket says "try later", not "signed out").
 */
export async function spendTicket(ticket: string | null): Promise<LiveGrant | null | 'unavailable'> {
  const t = tickets();
  if (!t || !ticket || !TICKET_ID.test(ticket)) return null;
  let raw: string | null;
  try {
    raw = await t.take(ticket);
  } catch (e) {
    logger.warn('Live ticket store unavailable', 'live-access', { error: e instanceof Error ? e.message : String(e) });
    return 'unavailable';
  }
  try {
    if (!raw) return null;
    const g = JSON.parse(raw) as LiveGrant;
    if (typeof g.userId !== 'string' || typeof g.sessionKey !== 'string' || !Array.isArray(g.orgIds) || !Array.isArray(g.siteIds)) return null;
    return g;
  } catch (e) {
    logger.warn('Live ticket could not be read', 'live-access', { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

const OWN = new Set<string>(Object.values(topics.me));
const ADMIN_KINDS = new Set(['admin', 'org', 'site', 'addition']);

/**
 * Whether a socket with this grant may listen for `topic`. `additionOrg` looks up an addition's
 * organization (null when there is none); it's asked only for a non-admin's `addition:<id>`.
 */
export async function mayHear(grant: LiveGrant, topic: string, additionOrg: (id: string) => Promise<string | null>): Promise<boolean> {
  if (!isTopic(topic)) return false;
  if (OWN.has(topic)) return true;
  const [kind, id] = topic.split(':');
  if (kind === 'control' || kind === 'user') return false;
  if (grant.admin) return ADMIN_KINDS.has(kind) && topic.includes(':');
  if (!id) return false;
  if (kind === 'org') return grant.orgIds.includes(id);
  if (kind === 'site') return grant.siteIds.includes(id);
  if (kind === 'addition') {
    const org = await additionOrg(id).catch(() => null);
    return org !== null && grant.orgIds.includes(org);
  }
  return false;
}

/**
 * The organizations and websites a member may hear, now. Read for the ticket, and again by an
 * open socket when it is asked for one it doesn't know (a site made, an org joined since).
 */
export async function memberAccess(userId: string): Promise<{ orgIds: string[]; siteIds: string[] }> {
  const orgIds = await getAccessibleOrgIds(userId);
  const siteIds = orgIds.length
    ? (await prisma.website.findMany({ where: { organizationId: { in: orgIds } }, select: { id: true } })).map((w) => w.id)
    : [];
  return { orgIds, siteIds };
}

/** An addition's organization, for `mayHear`. */
export async function additionOrganization(id: string): Promise<string | null> {
  const row = await prisma.additionRequest.findUnique({ where: { id }, select: { organizationId: true } });
  return row?.organizationId ?? null;
}
