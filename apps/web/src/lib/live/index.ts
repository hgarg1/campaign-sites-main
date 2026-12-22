'use client';

/**
 * LIVE (docs/LIVE_STATE_PLAN.md): portal pages show the current state without
 * a reload. A page hands its loader to `useLiveRefresh`, which calls it again
 * while the tab is visible (on a cadence, and at once on coming back, focus,
 * the network returning, or a change announced for one of its topics).
 *
 * The loader passed in must refresh quietly: no skeleton, no error that
 * replaces the page, no reset of what the person has selected or typed. A
 * thrown error keeps what is shown; the top bar's indicator says it is retrying.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { isPublished, topicMatches } from '@/lib/live-topics';
import { listenLive, liveSocketState, onLiveSocketState } from './socket';

export type Cadence = 'fast' | 'working' | 'normal' | 'slow';
export type LiveState = 'live' | 'paused' | 'retrying' | 'signed-out' | 'forbidden';

/**
 * Milliseconds. `fast`: a run that reports step-by-step progress (a build).
 * `working` starts here and eases up to `normal`.
 */
/** No two refreshes of one loader start closer than this, whatever asks for them. */
export const MIN_GAP_MS = 2_000;

export const CADENCE_MS = { fast: 3_000, working: 4_000, normal: 15_000, slow: 30_000, maxBackoff: 60_000, jitter: 2_000 } as const;

/**
 * PUSH-4 (P6): the safety poll while the tab's live socket is up, for a loader with topics; a change
 * arrives by the socket. `fast` stays until the build workflow publishes each stage (PUSH-7).
 */
// `fast` (a build reporting stage by stage) relaxes too, now the build workflow publishes each stage (P6, PUSH-7).
export const CONNECTED_MS = { fast: 30_000, working: 30_000, normal: 60_000, slow: 120_000 } as const;

/**
 * Thrown by a loader (or `liveJson`) when the session ended (401: refreshing stops) or access
 * changed (403: it checks again once a minute, and follows again when access returns).
 */
export class LiveAuthError extends Error {
  constructor(readonly status: 401 | 403, message?: string) {
    super(message || (status === 401 ? 'Signed out' : 'Access changed'));
    this.name = 'LiveAuthError';
  }
}

/**
 * Thrown by a loader (or `liveJson`) when what the page shows is gone (404):
 * refreshing stops, and the hook's `onGone` lets the page say so.
 */
export class LiveGoneError extends Error {
  constructor(message?: string) {
    super(message || 'Not found');
    this.name = 'LiveGoneError';
  }
}

/**
 * Reads a JSON response for a background refresh: a 401 or 403 stops it
 * (`LiveAuthError`), so does a 404 (`LiveGoneError`); another failure throws,
 * so what is shown stays.
 */
export async function liveJson<T>(res: Response): Promise<T> {
  if (res.status === 401 || res.status === 403) throw new LiveAuthError(res.status);
  if (res.status === 404) throw new LiveGoneError();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * For a loader that reads several answers and uses the ones that worked: a
 * 401 or 403 among them still stops the live refresh.
 */
export function assertLive(...responses: Response[]): void {
  for (const r of responses) if (r.status === 401 || r.status === 403) throw new LiveAuthError(r.status);
}

/**
 * After applying the answers that worked: any that failed is still a failed
 * refresh (the indicator says so and it backs off), not a quiet success.
 */
export function assertAllOk(...responses: Response[]): void {
  assertLive(...responses);
  const bad = responses.find((r) => !r.ok);
  if (bad) throw new Error(`HTTP ${bad.status}`);
}

// ---------------------------------------------------------------------------
// Topics: a change made here tells this tab's other listeners and the
// person's other tabs. Only the topic travels, never data.

const CHANNEL = 'campaignsites-live';
type Listener = (topic: string) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null | undefined;

function getChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = typeof window !== 'undefined' && typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
  channel?.addEventListener('message', (e: MessageEvent) => {
    if (typeof e.data === 'string' && e.data.length <= 200) listeners.forEach((l) => l(e.data));
  });
  return channel;
}

/** Moved to `lib/live-topics` (PUSH-2), shared with the server; still exported here. */
export { topicMatches };

/** Call after a change succeeds, with the topics it touched (e.g. `addition:<id>`, `admin:additions`). */
export function announceChange(...topics: string[]): void {
  const ch = getChannel();
  for (const t of topics) {
    listeners.forEach((l) => l(t));
    ch?.postMessage(t);
  }
}

function onAnnounced(l: Listener): () => void {
  getChannel();
  listeners.add(l);
  return () => void listeners.delete(l);
}

// ---------------------------------------------------------------------------
// The page's live state, for the top bar's indicator. Module state rather than
// context: a page's hooks run above the layout that holds the top bar.

type Entry = { state: LiveState; at: number | null };
const entries = new Map<number, Entry>();
const subscribers = new Set<() => void>();
let nextId = 1;
let snapshot: { state: LiveState | null; at: number | null } = { state: null, at: null };
const RANK: Record<LiveState, number> = { live: 0, paused: 1, retrying: 2, forbidden: 3, 'signed-out': 4 };

function publish() {
  let state: LiveState | null = null;
  let at: number | null = null;
  entries.forEach((e) => {
    if (state === null || RANK[e.state] > RANK[state]) state = e.state;
    if (e.at !== null && (at === null || e.at < at)) at = e.at;
  });
  if (state !== snapshot.state || at !== snapshot.at) {
    snapshot = { state, at };
    subscribers.forEach((s) => s());
  }
}

const SERVER = { state: null, at: null } as const;

/** The page's live state: the worst of its live loaders, and the oldest last refresh. Null when nothing on the page is live. */
export function useLiveStatus(): { state: LiveState | null; at: number | null } {
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb);
      return () => void subscribers.delete(cb);
    },
    () => snapshot,
    () => SERVER,
  );
}

/** For tests: forget every registered loader. */
export function resetLiveForTests() {
  entries.clear();
  listeners.clear();
  snapshot = { state: null, at: null };
}

// ---------------------------------------------------------------------------

export interface LiveOptions {
  /** `fast` for step-by-step progress, `working` while the platform works on what the page shows, `slow` for heavy pages. Default `normal`. */
  cadence?: Cadence;
  /** Refresh at once when one of these is announced (see `topicMatches`). */
  topics?: readonly string[];
  /**
   * Wait, silently: an action of the person's under way, a dialog asking them.
   * A refresh under way is cancelled; one skipped runs when the pause ends.
   */
  paused?: boolean;
  /**
   * Wait while the person edits something a refresh would overwrite (a draft,
   * a form). Like `paused`, and the indicator says so at once.
   */
  editing?: boolean;
  /** Off: no refreshing, and nothing shown in the indicator. Default true. */
  enabled?: boolean;
  /**
   * Counted in the top bar's indicator. Default true. False for the portal's
   * own chrome (bells, counts), which is live on every page and so says
   * nothing about the page itself.
   */
  indicator?: boolean;
  /** What the page shows is gone (a `LiveGoneError`): refreshing has stopped. */
  onGone?: () => void;
}

const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

/**
 * Calls `refresh` again while the page is open; see the module comment. The
 * page does its own first load: this only keeps it current.
 *
 * `refresh` gets an AbortSignal: pass it to fetch. It is aborted when the hook
 * pauses (an action of the person's starts) or goes away, so an older answer
 * never lands over the result of that action. An aborted refresh is not an
 * error; it runs again when the pause ends.
 */
export function useLiveRefresh(refresh: (signal: AbortSignal) => unknown, opts: LiveOptions = {}): void {
  const { cadence = 'normal', topics = [], paused = false, editing = false, enabled = true, indicator = true, onGone } = opts;
  const latest = useRef(refresh);
  latest.current = refresh;
  const gone = useRef(onGone);
  gone.current = onGone;
  const hold = paused || editing;
  const pausedRef = useRef(hold);
  const editingRef = useRef(editing);
  const onPause = useRef<(() => void) | null>(null);
  const topicKey = topics.join('\n');

  // Pausing cancels a refresh under way; one skipped while paused runs as soon as the pause ends.
  useEffect(() => {
    pausedRef.current = hold;
    editingRef.current = editing;
    onPause.current?.();
  }, [hold, editing]);

  useEffect(() => {
    if (!enabled) return;
    const id = nextId++;
    let entry: Entry = { state: editingRef.current ? 'paused' : 'live', at: Date.now() };
    const set = (state: LiveState, at = entry.at) => {
      entry = { state, at };
      if (!indicator) return;
      entries.set(id, entry);
      publish();
    };
    set(entry.state);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let stopped = false;
    let owed = false; // a refresh was skipped while paused, hidden or another ran
    let errors = 0;
    // Refused (403): access may come back (a reactivation, a role given back), so it keeps
    // checking, slowly, and at once for an announced change or on coming back to the tab.
    let forbidden = false;
    let working: number = CADENCE_MS.working;
    let attempted = Date.now(); // the page's own load just ran

    const want = topicKey ? topicKey.split('\n') : [];
    // Relaxed only when the server publishes every topic this loader listens for (see isPublished).
    const pushed = want.length > 0 && want.every(isPublished);
    const delay = () => {
      if (forbidden) return CADENCE_MS.maxBackoff;
      if (errors) return Math.min(CADENCE_MS.maxBackoff, CADENCE_MS.normal * 2 ** (errors - 1));
      if (pushed && liveSocketState() === 'live') return CONNECTED_MS[cadence] + (cadence === 'fast' ? 0 : Math.round(Math.random() * CADENCE_MS.jitter));
      if (cadence === 'fast') return CADENCE_MS.fast;
      if (cadence === 'working') {
        const d = working;
        working = Math.min(CADENCE_MS.normal, Math.round(working * 1.3));
        return d;
      }
      return CADENCE_MS[cadence] + Math.round(Math.random() * CADENCE_MS.jitter);
    };
    const schedule = (ms = delay()) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(tick, ms);
    };

    const run = async () => {
      if (stopped) return;
      if (controller) return void (owed = true);
      if (!visible() || pausedRef.current) {
        owed = true;
        return;
      }
      owed = false;
      const mine = new AbortController();
      controller = mine;
      attempted = Date.now();
      try {
        await latest.current(mine.signal);
        if (stopped) return;
        if (mine.signal.aborted) {
          owed = true;
          return;
        }
        errors = 0;
        forbidden = false;
        set('live', Date.now());
      } catch (e) {
        if (stopped) return;
        if (mine.signal.aborted) {
          owed = true;
          return;
        }
        if (e instanceof LiveAuthError) {
          if (e.status === 403) {
            // A refusal is an answer, not a failure: the back-off ends, and a later miss counts afresh.
            errors = 0;
            forbidden = true;
            set('forbidden');
            return;
          }
          stopped = true;
          clearTimeout(timer);
          set('signed-out');
          return;
        }
        if (e instanceof LiveGoneError) {
          // Nothing left to follow: out of the indicator, and the page says what happened.
          stopped = true;
          clearTimeout(timer);
          entries.delete(id);
          publish();
          gone.current?.();
          return;
        }
        errors += 1;
        // One miss on a flaky network is not worth saying; two in a row are.
        if (errors >= 2) set('retrying');
      } finally {
        if (controller === mine) controller = null;
      }
    };
    /** Runs, then sets the next: soon (after the gap) when one was asked for meanwhile and can run, else on the cadence. */
    function tick() {
      void run().finally(() => {
        // Not while another run is under way: its own tick sets the next (else this would spin).
        const due = owed && !controller && !errors && visible() && !pausedRef.current;
        schedule(due ? Math.max(0, attempted + MIN_GAP_MS - Date.now()) : undefined);
      });
    }
    /**
     * At once (a topic, the end of a pause), but never sooner than MIN_GAP
     * after the last try, and not past a back-off: while failing, the schedule
     * decides. `glance` (coming back, focus, online) is dropped rather than
     * owed when a run is under way or just ran: they arrive in pairs.
     */
    function now(glance = false) {
      if (stopped || errors > 0) return;
      // Refused: a glance (focus) is not worth asking again; an announced change or coming back is.
      if (glance && forbidden) return;
      const wait = attempted + MIN_GAP_MS - Date.now();
      if (glance && (controller || wait > 0)) return;
      if (wait > 0) {
        owed = true;
        return schedule(wait);
      }
      tick();
    }
    onPause.current = () => {
      if (stopped) return;
      if (editingRef.current !== (entry.state === 'paused') && entry.state !== 'retrying' && entry.state !== 'forbidden') set(editingRef.current ? 'paused' : 'live');
      if (pausedRef.current) {
        controller?.abort();
        return;
      }
      if (owed) now();
    };

    // Back in view or back online: the back-off is over, try now.
    const fresh = () => {
      errors = 0;
      now(!forbidden);
    };
    const onVisible = () => visible() && fresh();
    const onFocus = () => now(true);
    const onOnline = () => fresh();
    const off = want.length ? onAnnounced((t) => want.some((w) => topicMatches(w, t)) && now()) : () => undefined;
    // PUSH-4: a change heard on the tab's socket (or its catch-up after a gap) refreshes as an announced one does.
    // Only for a page that listens for something published already: no socket hearing nothing.
    const offSocket = want.some(isPublished) ? listenLive(want, () => now()) : () => undefined;
    // The socket going down: back to the full cadence at once, not after a relaxed wait.
    let wasLive = liveSocketState() === 'live';
    const offState = want.length
      ? onLiveSocketState(() => {
          const isLive = liveSocketState() === 'live';
          // Not over a refresh already owed (a change heard within the gap): that one stays due.
          if (wasLive && !isLive && !stopped && !controller && !errors && !owed) schedule();
          wasLive = isLive;
        })
      : () => undefined;

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      onPause.current = null;
      off();
      offSocket();
      offState();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      entries.delete(id);
      publish();
    };
  }, [enabled, cadence, topicKey, indicator]);
}
