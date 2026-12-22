'use client';

/**
 * LIVE-9: a fetched resource that stays current (docs/LIVE_STATE_PLAN.md).
 *
 * Loads `url` (with a loading state while nothing is shown yet), then keeps it
 * current through useLiveRefresh, quietly: no loading state, a failed refresh
 * keeps the data, and an answer equal to what is shown changes nothing.
 *
 * `hold`: a form built on this data has unsaved edits. Refreshing goes on; an
 * answer that changes what the form edits (`holdOn`, the form's seed; the
 * whole answer without it) is kept aside instead of replacing the data under
 * the form, and `changedElsewhere` says so. `takeLatest()` (or the hold
 * ending) applies it. An answer that changes only other fields is shown.
 *
 * Ordering: every answer shown bumps a generation, and a quiet answer that
 * started before it is dropped, so an older refresh never undoes a save.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { liveJson, useLiveRefresh, type LiveOptions } from './index';

export type ResourceLive = Pick<LiveOptions, 'cadence' | 'topics' | 'paused' | 'editing' | 'enabled' | 'indicator' | 'onGone' | 'relax'> & {
  /** Unsaved edits on a form built on this data: hold a changed answer aside. */
  hold?: boolean;
  /** The part of the answer the form edits (its seed). Only a change there is held. */
  holdOn?: (data: never) => unknown;
};

export interface LiveResource<T> {
  data: T;
  loading: boolean;
  error: Error | null;
  /**
   * Load again after this page's own action. Quiet once something is shown
   * (no loading state); a failure keeps what is shown; a form's held edits stay
   * held (a save shows its own answer through setData).
   */
  refetch: () => Promise<void>;
  /** Load again for a change made elsewhere: quiet, and a held form stays held. */
  reload: () => Promise<void>;
  /** Replace what is shown (a save's answer). Clears a held change. */
  setData: (next: T) => void;
  /** While held: what the form edits differs on the server from what it started from. */
  changedElsewhere: boolean;
  /** Apply the held answer (the form's "Load the latest"). */
  takeLatest: () => void;
}

const key = (v: unknown) => {
  try {
    return JSON.stringify(v) ?? '';
  } catch {
    return '';
  }
};

export function useLiveResource<T>(url: string | null, initial: T, pick: (json: unknown) => T = (j) => j as T, live: ResourceLive = {}): LiveResource<T> {
  const [data, setDataState] = useState<T>(initial);
  const [loading, setLoading] = useState(!!url);
  const [error, setError] = useState<Error | null>(null);
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  // Whether the first load for this URL has been tried: the live refresh starts then, so a failed
  // first load still recovers on the next tick, on focus or on coming back online.
  const [tried, setTried] = useState(false);
  // The first load was refused (403): the person never had this, so nothing to follow. Refusal
  // after something was shown is different (access changed): that one keeps checking (LIVE-14).
  const [refusedFirst, setRefusedFirst] = useState(false);
  const shown = useRef<T>(initial);
  const hasShown = useRef(false);
  const generation = useRef(0);
  const held = useRef<{ value: T } | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const liveRef = useRef(live);
  liveRef.current = live;

  const show = useCallback((next: T) => {
    generation.current++;
    shown.current = next;
    hasShown.current = true;
    held.current = null;
    setChangedElsewhere(false);
    setRefusedFirst(false);
    setError(null);
    setDataState(next);
  }, []);

  /** A quiet answer: shown, held, or nothing (equal, or older than what is shown). */
  const offer = useCallback(
    (next: T, startedAt: number, respectHold: boolean) => {
      if (startedAt !== generation.current) return;
      const { hold, holdOn } = liveRef.current;
      if (respectHold && hold) {
        const part = (v: T) => (holdOn ? (holdOn as (d: T) => unknown)(v) : v);
        if (key(part(next)) !== key(part(shown.current))) {
          // Under a form with edits, and what it edits changed: keep it aside and say so.
          held.current = { value: next };
          setChangedElsewhere(true);
          return;
        }
        held.current = null;
        setChangedElsewhere(false);
      }
      setError(null);
      if (key(next) !== key(shown.current)) show(next);
    },
    [show],
  );

  /** Quiet: throws its failure (for the live indicator) and keeps what is shown. */
  const quiet = useCallback(
    async (signal: AbortSignal | undefined, respectHold: boolean) => {
      if (!url) return;
      const startedAt = generation.current;
      const json = await liveJson(await fetch(url, { cache: 'no-store', signal }));
      if (signal?.aborted) return;
      offer(pickRef.current(json), startedAt, respectHold);
    },
    [url, offer],
  );

  // The first load for a URL (a new filter or page is a new URL): with the loading state, and
  // cancelled when the URL changes again, so a slower answer for an older search never lands.
  useEffect(() => {
    if (!url) {
      setLoading(false);
      return;
    }
    const ctl = new AbortController();
    generation.current++;
    setTried(false);
    setRefusedFirst(false);
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(url, { cache: 'no-store', signal: ctl.signal });
        if (res.status === 403 && !hasShown.current && !ctl.signal.aborted) setRefusedFirst(true);
        if (!res.ok) {
          // The route's own message when it gives one (a refusal reads better than a status).
          const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
          throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`);
        }
        const next = pickRef.current(await res.json());
        if (!ctl.signal.aborted) show(next);
      } catch (err) {
        if (!ctl.signal.aborted) setError(err instanceof Error ? err : new Error('Unknown error'));
      } finally {
        if (!ctl.signal.aborted) {
          setLoading(false);
          setTried(true);
        }
      }
    })();
    return () => ctl.abort();
  }, [url, show]);

  // The edits ended (saved or cancelled): a change held aside meanwhile is shown now.
  useEffect(() => {
    if (!live.hold && held.current) show(held.current.value);
  }, [live.hold, show]);

  useLiveRefresh((signal) => quiet(signal, true), {
    cadence: live.cadence,
    topics: live.topics,
    relax: live.relax,
    indicator: live.indicator,
    // Gone only once it was there: a link that never worked stays "not found", not "deleted".
    onGone: () => {
      if (hasShown.current) liveRef.current.onGone?.();
    },
    paused: !!live.paused || loading,
    editing: live.editing,
    enabled: (live.enabled ?? true) && !!url && tried && !refusedFirst,
  });

  const refetch = useCallback(async () => {
    if (!url) return;
    if (!hasShown.current) {
      // Nothing shown yet (the first load failed): load again with the loading state.
      // Dropped if the URL changed (or anything was shown) meanwhile.
      const startedAt = generation.current;
      setLoading(true);
      try {
        const res = await fetch(url, { cache: 'no-store' });
        // Refused again stays quiet; any other answer (a failure that passes) lets refreshing start.
        if (startedAt === generation.current) setRefusedFirst(res.status === 403);
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
          throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`);
        }
        const next = pickRef.current(await res.json());
        if (startedAt === generation.current) show(next);
      } catch (err) {
        if (startedAt === generation.current) setError(err instanceof Error ? err : new Error('Unknown error'));
      } finally {
        // Showing the answer moves the generation on, so "still ours" alone is not enough here:
        // loading ends when this attempt is still current or anything is shown by now (by this
        // answer or a quiet one). A newer URL's own load is left to end its loading itself.
        if (startedAt === generation.current || hasShown.current) setLoading(false);
      }
      return;
    }
    // After this page's own action: quiet. A form's edits stay held if what it edits changed
    // elsewhere (only a save's own answer, through setData, replaces them).
    await quiet(undefined, true).catch(() => undefined);
  }, [url, show, quiet]);

  const reload = useCallback(() => quiet(undefined, true).catch(() => undefined), [quiet]);

  const takeLatest = useCallback(() => {
    if (held.current) show(held.current.value);
  }, [show]);

  return { data, loading, error, refetch, reload, setData: show, changedElsewhere, takeLatest };
}
