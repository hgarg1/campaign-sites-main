import 'server-only';
import { liveCommands, liveKey, liveRedis, within } from './live-redis';
import { logger } from './logger';
import { isTopic, topics } from './live-topics';

/**
 * PUSH-2 (docs/LIVE_PUSH_PLAN.md, P2, P3, P5, P8): the change bus. A write that
 * commits publishes the topics it touched; every function instance holding
 * sockets hears them through Redis pub/sub and tells its own sockets.
 *
 * - Only topics travel, never data.
 * - A publish never fails a write: it never throws, and a bus that is down or
 *   slow is logged and skipped (the safety poll catches screens up).
 * - A topic's publishes within 250 ms go as one message.
 * - Each instance keeps one subscriber connection, however many sockets it holds.
 * - It runs on `LIVE_REDIS_URL` alone: setting `REDIS_URL` would switch on the
 *   old cache paths (P3). Without it nothing is published and nothing is heard.
 */

export const LIVE_CHANNEL = 'live:changes';
/** The channel, named for the environment outside production (lib/live-redis, liveKey). */
export const liveChannel = () => liveKey(LIVE_CHANNEL);
export const COALESCE_MS = 250;
export const PUBLISH_TIMEOUT_MS = 2_000;
export const MAX_TOPICS_PER_MESSAGE = 100;
/**
 * PUSH-12: the subscriber pings this often, and counts as lost when a PING isn't answered within
 * SUBSCRIBER_PING_TIMEOUT_MS. It hears nothing while nothing is published, so a dead connection (a
 * store restarted, a half-open socket) would otherwise leave its sockets deaf, unnoticed.
 */
export const SUBSCRIBER_PING_MS = 30_000;
export const SUBSCRIBER_PING_TIMEOUT_MS = 5_000;

export type LiveMessage = { topics: string[]; at: number };

/** How messages reach Redis, or another process in tests. */
export interface LiveTransport {
  publish(message: string): Promise<void>;
  /** `onDown`: the subscription is gone (its connection dropped after it was made). */
  subscribe(onMessage: (message: string) => void, onDown: () => void): Promise<void>;
}

function redisTransport(url: string): LiveTransport {
  return {
    async publish(message) {
      await (await liveCommands(url)).publish(liveChannel(), message);
    },
    async subscribe(onMessage, onDown) {
      // Not reconnected in place: messages published while it was away would be lost unheard.
      // It's dropped instead, its sockets told (1013), and the next socket opens a fresh one.
      const client = liveRedis(url, 'subscriber', { reconnect: false });
      let down = false;
      let pinger: ReturnType<typeof setTimeout> | undefined;
      const lost = () => {
        if (down) return;
        down = true;
        clearTimeout(pinger);
        void client.disconnect().catch(() => undefined);
        onDown();
      };
      // Redis answers a PING in subscribe mode (@redis/client 1.6 reads its "pong"). One at a
      // time; a failure or no answer in 5 s closes this subscriber's sockets with 1013.
      const ping = () => {
        pinger = setTimeout(() => {
          if (down) return;
          within(client.ping(), SUBSCRIBER_PING_TIMEOUT_MS).then(() => ping(), (e: unknown) => {
            logger.warn('Live subscriber ping failed', 'live-bus', { error: e instanceof Error ? e.message : String(e) });
            lost();
          });
        }, SUBSCRIBER_PING_MS);
        // Never what keeps a process alive.
        (pinger as { unref?: () => void }).unref?.();
      };
      try {
        await client.connect();
        await client.subscribe(liveChannel(), onMessage);
      } catch (e) {
        down = true;
        void client.disconnect().catch(() => undefined);
        throw e;
      }
      client.on('error', lost);
      client.on('end', lost);
      ping();
    },
  };
}

/** For tests (P11): an in-process bus. */
export function memoryTransport(): LiveTransport & { sent: string[]; drop: () => void } {
  const listeners: ((m: string) => void)[] = [];
  const downs: (() => void)[] = [];
  const sent: string[] = [];
  return {
    sent,
    /** The subscriber's connection drops. */
    drop() {
      listeners.length = 0;
      downs.splice(0).forEach((f) => f());
    },
    async publish(message) {
      sent.push(message);
      for (const l of listeners) void Promise.resolve().then(() => l(message));
    },
    async subscribe(onMessage, onDown) {
      listeners.push(onMessage);
      downs.push(onDown);
    },
  };
}

let transport: LiveTransport | null | undefined;
let pending = new Set<string>();
let flush: Promise<void> | null = null;
const handlers = new Set<(topics: string[], at: number) => void>();
const downHandlers = new Set<() => void>();
let subscribed: Promise<boolean> | null = null;

/** Whether there is a bus to publish on (`LIVE_REDIS_URL`, or a test's transport): a lookup only for a publish can be skipped without one. */
export const liveBusOn = (): boolean => bus() !== null;

function bus(): LiveTransport | null {
  if (transport === undefined) {
    const url = process.env.LIVE_REDIS_URL;
    transport = url ? redisTransport(url) : null;
  }
  return transport;
}

/** Tests: use this transport (null: no bus), and forget what was pending or subscribed. */
export function setLiveTransportForTests(next: LiveTransport | null | undefined): void {
  transport = next;
  pending = new Set();
  flush = null;
  handlers.clear();
  downHandlers.clear();
  subscribed = null;
}

function withTimeout(p: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), PUBLISH_TIMEOUT_MS);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

async function send(t: LiveTransport, batch: string[]): Promise<void> {
  for (let i = 0; i < batch.length; i += MAX_TOPICS_PER_MESSAGE) {
    const chunk = batch.slice(i, i + MAX_TOPICS_PER_MESSAGE);
    try {
      await withTimeout(t.publish(JSON.stringify({ topics: chunk, at: Date.now() } satisfies LiveMessage)));
    } catch (e) {
      // The rest is skipped too: a bus that failed one chunk would make every caller sharing this
      // flush wait a timeout per chunk. The screens catch up on their safety poll.
      try {
        logger.warn('Live bus publish skipped', 'live-bus', { topics: batch.length - i, error: e instanceof Error ? e.message : String(e) });
      } catch {
        // Never let logging hold up the flush.
      }
      return;
    }
  }
}

/**
 * After a write commits: the topics it touched, from `topics` in lib/live-topics.
 * Resolves once they're sent (or skipped); never rejects. Hand the promise to
 * `waitUntil` so the instance stays up for the 250 ms it waits.
 */
export function publishChange(...list: string[]): Promise<void> {
  const t = bus();
  if (!t) return Promise.resolve();
  const valid = list.filter((x) => isTopic(x));
  if (valid.length < list.length) logger.warn('Live bus dropped malformed topics', 'live-bus', { dropped: list.length - valid.length });
  if (valid.length === 0) return flush ?? Promise.resolve();
  for (const x of valid) pending.add(x);
  if (!flush) {
    flush = new Promise<void>((resolve) => {
      setTimeout(() => {
        const batch = [...pending];
        pending = new Set();
        flush = null;
        void send(t, batch).finally(resolve);
      }, COALESCE_MS);
    });
  }
  return flush;
}

/** A person's sessions or access changed: their sockets close (4401) or ask again (4403). */
export const sessionEnded = (sessionId: string) => publishChange(topics.control.sessionEnded(sessionId));
export const accessChanged = (userId: string) => publishChange(topics.control.accessChanged(userId));

function dispatch(raw: string): void {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return;
  }
  if (!message || typeof message !== 'object') return;
  const { topics: heard, at } = message as Partial<LiveMessage>;
  if (!Array.isArray(heard) || typeof at !== 'number') return;
  const valid = heard.slice(0, MAX_TOPICS_PER_MESSAGE).filter((x) => isTopic(x));
  if (valid.length === 0) return;
  for (const h of handlers) {
    try {
      h(valid, at);
    } catch (e) {
      logger.warn('Live bus handler failed', 'live-bus', { error: e instanceof Error ? e.message : String(e) });
    }
  }
}

/** The subscriber was lost: forget it (the next socket opens a fresh one), and tell those listening. */
function subscriberLost(): void {
  logger.warn('Live bus subscriber lost', 'live-bus', { listening: handlers.size });
  subscribed = null;
  const told = [...downHandlers];
  downHandlers.clear();
  for (const f of told) {
    try {
      f();
    } catch {
      // A socket already closing.
    }
  }
}

/**
 * Hear every change published on any instance. The instance's one subscriber
 * opens on the first call; `ready` says whether it's listening (false without
 * a bus, or when Redis can't be reached: a later call tries again). `onDown`
 * runs if the subscriber is lost later: whatever was published meanwhile was
 * missed, so a socket closes (1013) and its tab catches up on reconnecting.
 */
export function subscribeChanges(handler: (topics: string[], at: number) => void, onDown?: () => void): { ready: Promise<boolean>; stop: () => void } {
  handlers.add(handler);
  if (onDown) downHandlers.add(onDown);
  const stop = () => {
    handlers.delete(handler);
    if (onDown) downHandlers.delete(onDown);
  };
  const t = bus();
  if (!t) return { ready: Promise.resolve(false), stop };
  if (!subscribed) {
    subscribed = t.subscribe(dispatch, subscriberLost).then(
      () => true,
      (e) => {
        logger.warn('Live bus subscriber could not connect', 'live-bus', { error: e instanceof Error ? e.message : String(e) });
        subscribed = null;
        return false;
      },
    );
  }
  return { ready: subscribed, stop };
}
