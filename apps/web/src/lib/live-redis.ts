import 'server-only';
import { createClient } from 'redis';
import { logger } from './logger';

export type LiveRedis = ReturnType<typeof createClient>;

/**
 * A Redis client for live updates (PUSH-2, PUSH-3). Fails closed and fast:
 *  - Its first connect gives up after one `connectTimeout`, rather than retrying for ever (a
 *    numeric reconnect strategy retries the first connect too), so a ticket or a socket waiting
 *    on it hears "off" in seconds, not at the function's end.
 *  - Once it has been up, it reconnects with a backoff, unless `reconnect` is false (the
 *    subscriber: it is replaced instead, and its sockets told, so nothing goes deaf unnoticed).
 *  - Commands fail at once while it's down, rather than queueing behind a reconnect.
 */
export function liveRedis(url: string, role: string, opts: { connectTimeout?: number; reconnect?: boolean } = {}): LiveRedis {
  let up = false;
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: opts.connectTimeout ?? 2_000,
      reconnectStrategy: (retries: number) =>
        up && opts.reconnect !== false ? Math.min(250 * 2 ** retries, 10_000) : new Error(`Live ${role}: Redis unreachable`),
    },
  });
  client.on('ready', () => {
    up = true;
  });
  client.on('error', (e: unknown) => logger.warn(`Live ${role} connection error`, 'live-redis', { error: e instanceof Error ? e.message : String(e) }));
  return client;
}

/**
 * Keys and the channel are named for the deployment's environment outside production, so a
 * preview sharing the store can't mint production tickets or reach production sockets by
 * accident. (A separate store for previews is still the stronger line: see the plan.)
 */
export function liveKey(name: string): string {
  const env = process.env.VERCEL_ENV;
  return env && env !== 'production' ? `${env}:${name}` : name;
}

let commands: { url: string; client: Promise<LiveRedis> } | null = null;

/** The instance's one client for commands (publishes, tickets); the subscriber has its own. */
export function liveCommands(url: string): Promise<LiveRedis> {
  if (!commands || commands.url !== url) {
    const c = liveRedis(url, 'commands');
    const client = c.connect().then(
      () => c,
      (e) => {
        if (commands?.client === client) commands = null;
        void c.disconnect().catch(() => undefined);
        throw e;
      },
    );
    commands = { url, client };
  }
  return commands.client;
}

/** A command that answers within `ms`, or fails (a slow store is a down store here). */
export function within<T>(p: Promise<T>, ms = 2_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Live Redis timed out')), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}
