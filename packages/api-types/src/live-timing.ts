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
} as const;
