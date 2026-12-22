/**
 * LIVE and PUSH (docs/LIVE_STATE_PLAN.md, docs/LIVE_PUSH_PLAN.md P6, P8, P9):
 * how often a screen refreshes on its own, and how a live socket reconnects.
 * Shared by the web (`lib/live`) and the phone app (`lib/live`), so both keep
 * the same rhythm. No imports: it runs in a browser and in the app.
 */

/** No two refreshes of one loader start closer than this, whatever asks for them (P8). */
export const MIN_GAP_MS = 2_000;

/**
 * Milliseconds. `fast`: a run that reports step-by-step progress (a build).
 * `working` starts here and eases up to `normal`.
 */
export const CADENCE_MS = { fast: 3_000, working: 4_000, normal: 15_000, slow: 30_000, maxBackoff: 60_000, jitter: 2_000 } as const;

/**
 * PUSH-4 (P6): the safety poll while the live socket is up, for a loader whose every topic is
 * published (`isPublished`); a change arrives by the socket. `fast` (a build reporting stage by
 * stage) relaxes too, now the build workflow publishes each stage (PUSH-7).
 */
export const CONNECTED_MS = { fast: 30_000, working: 30_000, normal: 60_000, slow: 120_000 } as const;

export type Cadence = 'fast' | 'working' | 'normal' | 'slow';

/** The live socket's waits (P9). */
export const SOCKET_MS = {
  jitter: 3_000,
  backoffMin: 1_000,
  backoffMax: 30_000,
  busDown: 30_000,
  /**
   * After a 1013 (the bus down) each client waits `busDown` and up to this much more, at random:
   * every socket of an instance closes together, and shouldn't come back together (PUSH-12).
   */
  busDownSpread: 30_000,
  /** Live updates are off here (503): ask again in a while. */
  off: 5 * 60_000,
  /** A browser tab hidden this long closes its socket; it reopens when shown. (The app closes at once in the background.) */
  hidden: 5 * 60_000,
  /** With nothing listening (between pages) it waits this long before closing. */
  idle: 10_000,
  /** Nothing heard this long (the server says it's alive every 25 s): the socket is dead. */
  silence: 60_000,
  /** A ticket that hasn't come back by now isn't coming. */
  ticket: 10_000,
  /**
   * Listening changes within this go out as one message (screens and hooks arriving and leaving
   * together, or a step apart as each loads): the server takes 60 a minute and 8 waiting.
   */
  sync: 250,
  /**
   * A topic the server refused (`{ "refused": [...] }`) that a new site or membership could
   * explain (`org:`, `site:`, `addition:`) is asked for once more after this, on the same socket:
   * the server reads a person's access again at most every 30 s (PUSH-12).
   */
  refusedRetry: 30_000,
  /** A refused topic asked for again counts as taken once the server has been quiet about it this long. */
  refusedSettle: 5_000,
} as const;

/** Refused topics worth asking for once more (PUSH-12): ones a site made or an org joined since the ticket could allow. */
export const RETRY_REFUSED = /^(org|site|addition):/;

/**
 * Subscribe and unsubscribe frames are kept under this many bytes (the server's limit is 16 KB);
 * more goes in several frames (PUSH-12). Topics are ASCII, so a character is a byte.
 */
export const SOCKET_FRAME_BYTES = 12_000;

/**
 * What to drop and what to add, as the frames to send: one when it fits (the server applies its
 * unsubscribe, then its subscribe), else several, every unsubscribe before any subscribe.
 */
export function subscriptionFrames(drop: readonly string[], add: readonly string[], maxBytes = SOCKET_FRAME_BYTES): string[] {
  if (!drop.length && !add.length) return [];
  const one = JSON.stringify({ ...(drop.length ? { unsubscribe: drop } : {}), ...(add.length ? { subscribe: add } : {}) });
  if (one.length <= maxBytes) return [one];
  const frames: string[] = [];
  const pack = (key: 'unsubscribe' | 'subscribe', list: readonly string[]) => {
    // `{"key":[` + `]}`, then each topic quoted, with a comma between.
    const base = key.length + 7;
    let part: string[] = [];
    let size = base;
    for (const t of list) {
      const quoted = JSON.stringify(t).length;
      if (part.length && size + 1 + quoted > maxBytes) {
        frames.push(JSON.stringify({ [key]: part }));
        part = [];
        size = base;
      }
      size += quoted + (part.length ? 1 : 0);
      part.push(t);
    }
    if (part.length) frames.push(JSON.stringify({ [key]: part }));
  };
  pack('unsubscribe', drop);
  pack('subscribe', add);
  return frames;
}
