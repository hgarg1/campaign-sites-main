/**
 * PUSH-9/PUSH-10 (docs/LIVE_PUSH_PLAN.md, Phase 3): how a screen stays current
 * while it is in front. One machine for every loader in the app: the admin
 * screens (`useAdminLoad`) and the campaign screens (`useLiveRefresh`).
 *
 *  - Coming to the screen loads it (unless the same thing loaded a moment ago).
 *  - A change heard on the app's live socket for one of its `topics` (or a
 *    notification about it, `live.deliverLocal`) refreshes it quietly: the
 *    screen's loader is told it is quiet, keeps what is shown when it fails,
 *    and shows no spinner.
 *  - A safety poll runs at LIVE's cadence, relaxed (P6) only while the socket
 *    is up and every topic is published (`isPublished`). It runs only while
 *    the screen is in front, and never in the background.
 *  - No two refreshes start closer than MIN_GAP_MS (P8): changes heard in a
 *    burst, and a notification about one already heard, make one refresh.
 *  - Nothing refreshes on its own while `paused` (a sheet or form is open):
 *    what the person is reading and typing stays as it is, and a refresh owed
 *    runs when it closes. A quiet answer that lands after the pause began is
 *    held too (`held()`).
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { CADENCE_MS, CONNECTED_MS, MIN_GAP_MS, type Cadence } from '@campaignsites/api-types/live-timing';
import { isPublished } from '@campaignsites/api-types/live-topics';
import { ApiError } from './api';
import { live as appLive, monotonic } from './live';

/** How a load went: shown, failed (kept what was shown), refused or gone (nothing to follow for now), or held (paused meanwhile). */
export type LoadOutcome = 'ok' | 'failed' | 'refused' | 'held';

/**
 * A screen's loader. `quiet` is true for a refresh of its own (a change heard, the poll): it keeps
 * what is shown when it fails. `held()` is true while a sheet or form is open, or when one opened
 * since this load started (even if it has closed again): a quiet answer then is not shown (return
 * 'held'), and is asked for again once nothing is open.
 */
export type Loader = (quiet: boolean, held: () => boolean) => Promise<LoadOutcome>;

export type LiveLoadOptions = {
  /** Change topics the screen shows (built by `topics`): hearing one refreshes it. */
  topics?: readonly string[];
  /** Hold every refresh of its own: a sheet or form is open. One owed runs when this ends. */
  paused?: boolean;
  /** LIVE's cadence for the safety poll. Default `normal`. */
  cadence?: Cadence;
  /** What the loader loads (a path): coming back to the same thing within MIN_GAP_MS doesn't load it again. */
  key?: string;
  /** False: neither loaded, polled nor listening (still loading by other means, or locked). Default true. */
  enabled?: boolean;
  /** When what is shown was loaded by other means (ms): coming to the screen within MIN_GAP_MS of it doesn't load it again. */
  loadedAt?: number;
  /** The person's access changed (a 4403): ask again what they may open. */
  onAccessChanged?: () => void;
  /**
   * Which screens listen on the socket. `published` (the admin screens, as PUSH-9 built them): only
   * one that hears some published topic, so no socket is held open for names nobody publishes (since
   * PUSH-12 that is every topic but `NOT_PUBLISHED` in live-topics: logs, analytics, monitoring).
   * `any` (the campaign screens): every topic it shows. `isPublished` decides the relaxed cadence and
   * "Live" for both.
   */
  listen?: 'published' | 'any';
  /**
   * PUSH-12: false keeps the full cadence while the socket is up, and says no "Live": for a screen
   * derived from many writers that don't publish its topics. It still listens, and refreshes for a
   * change heard. Default true.
   */
  relax?: boolean;
};

/** For a loader: a failure that is the server refusing it (it may no longer be this person's to see), not one worth trying again. */
export function isRefusal(e: unknown): boolean {
  return e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429;
}

/** For a loader: the outcome of a load that failed with `e`. */
export const failedWith = (e: unknown): LoadOutcome => (isRefusal(e) ? 'refused' : 'failed');

/** For a loader: whether `e` is the phone being offline. */
export const isOffline = (e: unknown): boolean => e instanceof ApiError && e.status === 0;

const NO_TOPICS: readonly string[] = [];
// iOS passes through `inactive` (the app switcher, a call); only the background holds refreshes.
const foreground = () => AppState.currentState !== 'background';

/** Whether the app's live socket is up. */
export function useSocketLive(): boolean {
  return useSyncExternalStore(appLive.onState, () => appLive.state() === 'live');
}

/** Whether the socket refused any of these topics (PUSH-12): their changes won't come by it. */
function useAnyRefused(topics: readonly string[]): boolean {
  return useSyncExternalStore(appLive.onState, () => topics.some(appLive.refused));
}

/**
 * The machine itself (the module comment). Returns `refresh`, a load the person asked for (a pull):
 * not quiet, and the poll starts again from it; and `live`, whether the socket is up and every topic
 * is published (a screen also checks that its last refresh worked before it says "Live").
 */
export function useLiveLoad(load: Loader, opts: LiveLoadOptions = {}) {
  const { topics = NO_TOPICS, paused = false, cadence = 'normal', key = '', enabled = true, loadedAt, onAccessChanged, listen = 'published', relax = true } = opts;
  const pausedRef = useRef(paused);
  /** The last load of any kind, and its key: a screen just loaded isn't loaded again at once. */
  const last = useRef<{ key: string; at: number } | null>(null);
  /** The running poll's hooks, while the screen is in front. */
  const poll = useRef<{ resume: () => void; fetched: (o: LoadOutcome) => void; now: () => void } | null>(null);
  const accessRef = useRef(onAccessChanged);
  const loadedAtRef = useRef(loadedAt);
  const topicKey = topics.join('\n');

  // Before the focus effect below, so it reads them as they are now.
  useEffect(() => {
    accessRef.current = onAccessChanged;
    loadedAtRef.current = loadedAt;
  });

  /** Pauses begun so far: an answer to a load started before one began is held, even if it has ended. */
  const pauses = useRef(paused ? 1 : 0);
  const attempt = useCallback(
    (quiet: boolean) => {
      last.current = { key, at: monotonic() };
      // Held while paused, and also when a pause began after it started (and perhaps already
      // ended): a save made meanwhile is newer than what this load read.
      const since = pauses.current;
      return load(quiet, () => pausedRef.current || pauses.current !== since);
    },
    [load, key],
  );

  // While the screen is in front: loaded on coming to it, then kept current (the module comment).
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return undefined;
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let running = false;
      let owed = false; // a refresh was asked for while paused, in the background or while one ran
      let errors = 0;
      // Refused or gone: it may come back (a role given back), so it looks again, slowly.
      let refused = false;
      let working: number = CADENCE_MS.working;
      /** When the last refresh started, on `monotonic` (the phone's clock may be set back). */
      let attempted = -Infinity;
      /** Refreshes started, and how many had when the app went to the background. */
      let starts = 0;
      let startsBefore = 0;

      const want = topicKey ? topicKey.split('\n') : [];
      // Relaxed only when the server publishes every topic this screen listens for (isPublished).
      const pushed = relax && want.length > 0 && want.every(isPublished);
      // PUSH-12: and only while the socket is up and took every one of them (none refused).
      const relaxed = () => pushed && appLive.state() === 'live' && !want.some(appLive.refused);
      // On the socket: see `listen`.
      const listening = listen === 'any' ? want.length > 0 : want.some(isPublished);
      const delay = () => {
        if (refused) return CADENCE_MS.maxBackoff;
        // Backing off from the screen's own cadence (a fast build page, a slow quiet area).
        if (errors) return Math.min(CADENCE_MS.maxBackoff, CADENCE_MS[cadence] * 2 ** (errors - 1));
        if (relaxed()) return CONNECTED_MS[cadence] + (cadence === 'fast' ? 0 : Math.round(Math.random() * CADENCE_MS.jitter));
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
      const fetched = (outcome: LoadOutcome) => {
        if (outcome === 'held') owed = true;
        else {
          errors = outcome === 'failed' ? errors + 1 : 0;
          refused = outcome === 'refused';
        }
      };
      const run = async () => {
        if (stopped) return;
        if (running || !foreground() || pausedRef.current) {
          owed = true;
          return;
        }
        owed = false;
        running = true;
        starts += 1;
        attempted = monotonic();
        const outcome = await attempt(true);
        running = false;
        if (!stopped) fetched(outcome);
      };
      /** Runs, then sets the next: soon (after the gap) when one was asked for meanwhile and can run, else on the cadence. */
      function tick() {
        void run().finally(() => {
          const due = owed && !running && !errors && foreground() && !pausedRef.current;
          schedule(due ? untilGap() : undefined);
        });
      }
      /** How long until MIN_GAP has passed since the last try (an elapsed time below 0 counts as 0). */
      function untilGap() {
        return MIN_GAP_MS - Math.min(MIN_GAP_MS, Math.max(0, monotonic() - attempted));
      }
      /** At once (a change heard, a pause ending), but never sooner than MIN_GAP after the last try, nor past a back-off. */
      function now() {
        if (stopped || errors > 0) return;
        const wait = untilGap();
        if (wait > 0) {
          owed = true;
          return schedule(wait);
        }
        // The poll's own timer goes: overdue, it would start a second refresh behind this one.
        clearTimeout(timer);
        tick();
      }

      poll.current = {
        now,
        resume: () => {
          if (!pausedRef.current && owed) now();
        },
        fetched: (outcome) => {
          if (stopped) return;
          attempted = monotonic();
          owed = false;
          fetched(outcome);
          schedule();
        },
      };

      // Coming to the screen loads it, unless this was loaded a moment ago (its topics changed, say).
      // (`loadedAt` is the phone's clock, as shown in "As of": one in the future, the clock set back, is no reason to wait.)
      const recent = [last.current?.key === key ? monotonic() - last.current.at : NaN, loadedAtRef.current === undefined ? NaN : Date.now() - loadedAtRef.current].filter(
        (ago) => ago >= 0 && ago < MIN_GAP_MS,
      );
      if (recent.length) {
        attempted = monotonic() - Math.min(...recent);
        schedule();
      } else tick();

      // A change heard (or the socket's catch-up after a gap, or coming back to the foreground)
      // refreshes it; a 4403 also asks again what this person may open.
      // Back after a gap (a reconnect, the foreground): a refresh that failed meanwhile (offline, say)
      // is tried again at once, its back-off over, rather than after up to a minute.
      const offSocket = listening
        ? appLive.listen(
            want,
            (why) => {
              if (why === 'catch-up') errors = 0;
              now();
            },
            () => accessRef.current?.(),
          )
        : () => undefined;
      let wasLive = appLive.state() === 'live';
      let wasRelaxed = relaxed();
      const offState = listening
        ? appLive.onState(() => {
            const isLive = appLive.state() === 'live';
            const isRelaxed = relaxed();
            // The socket going down, or refusing one of its topics: back to the full cadence at
            // once, not after a relaxed wait.
            if (wasRelaxed && !isRelaxed && !stopped && !running && !errors && !owed) schedule();
            wasRelaxed = isRelaxed;
            // Up for the first time after failing (the phone was offline): the same as a catch-up. A
            // reconnect's own catch-up comes first and has already done this.
            if (!wasLive && isLive && errors && !stopped) {
              errors = 0;
              now();
            }
            wasLive = isLive;
          })
        : () => undefined;
      // Back from the background: it refreshes, a screen whose last refresh failed included (its
      // back-off is over). The socket's own "came back" runs first: it refreshes a screen that is
      // not backing off, and then this adds nothing; it finds a failed one still backing off, and
      // then this refreshes it.
      let wasBackground = !foreground();
      const app = AppState.addEventListener('change', (next) => {
        if (next === 'background') {
          wasBackground = true;
          startsBefore = starts;
        } else if (next === 'active' && wasBackground) {
          wasBackground = false;
          errors = 0;
          if (starts === startsBefore) now();
        }
      });

      return () => {
        stopped = true;
        clearTimeout(timer);
        poll.current = null;
        offSocket();
        offState();
        app?.remove();
      };
    }, [attempt, topicKey, cadence, key, enabled, listen, relax]),
  );

  // A sheet opening holds what a quiet refresh would bring; closing it runs one owed meanwhile.
  useEffect(() => {
    if (paused && !pausedRef.current) pauses.current += 1;
    pausedRef.current = paused;
    if (!paused) poll.current?.resume();
  }, [paused]);

  const refresh = useCallback(async (): Promise<LoadOutcome> => {
    const outcome = await attempt(false);
    poll.current?.fetched(outcome);
    return outcome;
  }, [attempt]);

  /** A quiet refresh soon, through the minimum gap (after the person's own change, say): no spinner, nothing reset. */
  const nudge = useCallback(() => poll.current?.now(), []);

  const socketLive = useSocketLive();
  const anyRefused = useAnyRefused(topics);
  const live = socketLive && relax && !anyRefused && topics.length > 0 && topics.every(isPublished);
  return { refresh, nudge, live };
}

/**
 * PUSH-10: a campaign screen follows its changes. `load` is the screen's own loader (see `Loader`);
 * the screen keeps its own state. Every topic it shows is listened for (`listen: 'any'`).
 * Returns `refresh` for a pull, `nudge` for a quiet refresh after the person's own change, and `live`: the socket is up and
 * every topic is published, for `AsOf` (with the screen's own "and the last refresh worked").
 */
export function useLiveRefresh(topics: readonly string[], load: Loader, opts: Omit<LiveLoadOptions, 'topics' | 'listen'> = {}) {
  return useLiveLoad(load, { ...opts, topics, listen: 'any' });
}
