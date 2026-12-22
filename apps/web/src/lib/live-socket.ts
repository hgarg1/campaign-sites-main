import 'server-only';
import { logger } from './logger';
import { subscribeChanges } from './live-bus';
import { MAX_TOPICS_PER_SOCKET, mayHear, type LiveGrant } from './live-access';
import { asOwnTopic, topicMatches, topics } from './live-topics';

/**
 * PUSH-3 (docs/LIVE_PUSH_PLAN.md): one open socket, after its ticket was spent.
 *
 * The client may send only `{ "subscribe": [...] }` and `{ "unsubscribe": [...] }`. A socket
 * listens for at most 200 topics. Anything else is ignored.
 *
 * The server sends:
 *  - `{ "ready": true }` once it's listening on the bus;
 *  - `{ "refused": [...] }` after a subscribe, for the topics it didn't take (not allowed, past
 *    200, or not allowed yet: a grant read again at most every 30 s). The client keeps polling for
 *    those; an older client ignores the message (PUSH-12, Phase 4 audit);
 *  - `{ "changed": [...] }` for the topics heard that the socket listens for;
 *  - a ping frame and `{ "alive": true }` every 25 s (a browser can't see ping frames; a client
 *    hearing nothing for a minute knows its socket is dead).
 *
 * It closes with:
 *  - 4401: the session ended; the client stops;
 *  - 4403: the person's access changed; the client asks for a new ticket, which is checked afresh;
 *  - 4000: its time is nearly up; the client reconnects at once (P9);
 *  - 1013: the bus isn't reachable, or was lost; the client polls, and tries again later;
 *  - 1008: it broke the limits (too many messages, refusals or queued subscribes).
 */

export const PING_MS = 25_000;
/** Closed this long before the platform's deadline, cleanly, rather than cut off (P9). */
export const RENEW_BEFORE_MS = 5_000;
/** Renewals are spread over this much more, so tabs that connected together don't renew together. */
export const RENEW_SPREAD_MS = 60_000;
export const CLOSE = { renew: 4000, sessionEnded: 4401, accessChanged: 4403, busDown: 1013, ticket: 4401, policy: 1008 } as const;
/** Limits on what a client may ask of its socket (an honest client sends a few small diffs). */
export const SOCKET_LIMITS = {
  /** Messages a minute. */
  messagesPerMinute: 60,
  /** Messages waiting their turn. */
  queued: 8,
  /** Topics refused over the socket's life. */
  refused: 2 * MAX_TOPICS_PER_SOCKET,
  /** Additions whose organization it remembers. */
  lookups: 1_000,
} as const;

/** What the socket needs of a WebSocket (the `ws` package's, at runtime). */
export interface LiveSocket {
  send(data: string): void;
  close(code: number, reason: string): void;
  ping(): void;
  on(event: 'message', fn: (data: unknown) => void): void;
  on(event: 'error', fn: (error: unknown) => void): void;
  on(event: 'close', fn: () => void): void;
}

type Options = {
  /** When the platform ends the function (getDeadline()); the socket closes RENEW_BEFORE_MS before it. */
  deadline: number;
  now?: () => number;
  random?: () => number;
  additionOrg: (id: string) => Promise<string | null>;
  /** A member's organizations and websites now, read again when a topic is refused (at most every ACCESS_REFRESH_MS). */
  refreshAccess?: () => Promise<{ orgIds: string[]; siteIds: string[] }>;
};

/** How often a socket may read its person's access again, for a topic its grant didn't have. */
export const ACCESS_REFRESH_MS = 30_000;
const REFRESHABLE = /^(org|site|addition):/;

/** The distinct topics asked for, at most `max` (the frame's size bounds them anyway: 16 KB). */
function readTopics(value: unknown, max = MAX_TOPICS_PER_SOCKET): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((t): t is string => typeof t === 'string'))].slice(0, max) : [];
}

export function runLiveSocket(ws: LiveSocket, ticketGrant: LiveGrant, opts: Options): void {
  // The ticket's grant; a member's organizations and websites are read again as they grow.
  const grant: LiveGrant = { ...ticketGrant, orgIds: [...ticketGrant.orgIds], siteIds: [...ticketGrant.siteIds] };
  let refreshedAt = -Infinity;
  const now = opts.now ?? Date.now;
  const listening = new Set<string>();
  let closed = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  // Each addition's organization, asked once per socket (misses too).
  const orgOf = new Map<string, string | null>();
  const additionOrg = async (id: string) => {
    if (orgOf.has(id)) return orgOf.get(id) ?? null;
    const org = await opts.additionOrg(id);
    if (orgOf.size < SOCKET_LIMITS.lookups) orgOf.set(id, org);
    return org;
  };
  let refused = 0;
  let queued = 0;
  let windowStart = now();
  let inWindow = 0;

  const shut = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    try {
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  };

  const bus = subscribeChanges((heard) => {
    if (closed) return;
    const out = new Set<string>();
    for (const t of heard) {
      if (t === topics.control.sessionEnded(grant.sessionKey)) return shut(CLOSE.sessionEnded, 'session ended');
      if (t === topics.control.accessChanged(grant.userId)) return shut(CLOSE.accessChanged, 'access changed');
      if (t.startsWith('control:')) continue;
      if (t.startsWith('user:')) {
        const own = asOwnTopic(t, grant.userId);
        if (own && listening.has(own)) out.add(own);
        continue;
      }
      for (const l of listening) {
        if (topicMatches(l, t)) {
          out.add(t);
          break;
        }
      }
    }
    if (out.size) ws.send(JSON.stringify({ changed: [...out] }));
  }, () => shut(CLOSE.busDown, 'live updates lost'));

  void bus.ready.then((ok) => {
    if (!ok) shut(CLOSE.busDown, 'live updates unavailable');
    else if (!closed) ws.send(JSON.stringify({ ready: true }));
  });

  // Serialised, so a subscribe that waits on a lookup can't be overtaken by a later unsubscribe.
  let queue = Promise.resolve();
  ws.on('message', (data) => {
    if (closed) return;
    if (now() - windowStart >= 60_000) {
      windowStart = now();
      inWindow = 0;
    }
    if (++inWindow > SOCKET_LIMITS.messagesPerMinute || queued >= SOCKET_LIMITS.queued) return shut(CLOSE.policy, 'too many messages');
    queued++;
    queue = queue.then(async () => {
      if (closed) return;
      let message: unknown;
      try {
        message = JSON.parse(String(data));
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;
      const { subscribe, unsubscribe } = message as { subscribe?: unknown; unsubscribe?: unknown };
      for (const t of readTopics(unsubscribe)) listening.delete(t);
      const asked = readTopics(subscribe, Infinity);
      // What wasn't taken is said, so the client keeps polling for it rather than trusting the socket.
      const notTaken: string[] = asked.slice(MAX_TOPICS_PER_SOCKET);
      for (const t of asked.slice(0, MAX_TOPICS_PER_SOCKET)) {
        if (listening.has(t)) continue;
        if (listening.size >= MAX_TOPICS_PER_SOCKET) {
          notTaken.push(t);
          continue;
        }
        if (await mayHear(grant, t, additionOrg)) {
          listening.add(t);
          continue;
        }
        if (++refused > SOCKET_LIMITS.refused) return shut(CLOSE.policy, 'too many refused topics');
        // Not in the grant: perhaps a site made or an org joined since the ticket. Look once more.
        if (grant.admin || !opts.refreshAccess || !REFRESHABLE.test(t) || now() - refreshedAt < ACCESS_REFRESH_MS) {
          notTaken.push(t);
          continue;
        }
        refreshedAt = now();
        const fresh = await opts.refreshAccess().catch(() => null);
        if (closed) return;
        if (fresh) {
          grant.orgIds = fresh.orgIds;
          grant.siteIds = fresh.siteIds;
          if (await mayHear(grant, t, additionOrg)) {
            listening.add(t);
            continue;
          }
        }
        notTaken.push(t);
      }
      if (notTaken.length && !closed) ws.send(JSON.stringify({ refused: notTaken }));
    })
      .catch((e) => logger.warn('Live socket message failed', 'live-socket', { error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        queued--;
      });
  });

  // A frame over the size limit, or a broken one: ws reports it here, and an unheard error would
  // bring the instance down. The socket closes itself after it.
  ws.on('error', (e) => logger.warn('Live socket error', 'live-socket', { error: e instanceof Error ? e.message : String(e) }));

  timers.push(
    setInterval(() => {
      if (closed) return;
      ws.ping();
      ws.send(JSON.stringify({ alive: true }));
    }, PING_MS),
  );
  const spread = Math.round((opts.random ?? Math.random)() * RENEW_SPREAD_MS);
  timers.push(setTimeout(() => shut(CLOSE.renew, 'renew'), Math.max(0, opts.deadline - now() - RENEW_BEFORE_MS - spread)));

  ws.on('close', () => {
    closed = true;
    bus.stop();
    for (const t of timers) clearTimeout(t);
  });
}
