'use client';

/**
 * LIVE-8: a form on live data. `useDirty` reports whether the form's values
 * differ from what it was seeded with, for the resource's `hold` (so a change
 * made elsewhere is held aside, not typed over). One render behind, which is
 * all a hold needs.
 */
import { useCallback, useEffect, useState } from 'react';

const key = (v: unknown) => {
  try {
    return JSON.stringify(v) ?? '';
  } catch {
    return '';
  }
};

/**
 * A stable key for a form's seed, for the effect that copies it into the form:
 * the form is reseeded when the seeded values change, not whenever the
 * resource does (a site's build status, say), so a keystroke made in the
 * render before the dirty flag lands is never wiped.
 */
export const seedKey = (seed: unknown) => key(seed);

/** [dirty, report]: call `useReportDirty(report, form, seed)` after the form's state. */
export function useDirtyFlag() {
  return useState(false);
}

export function useReportDirty(report: (dirty: boolean) => void, form: unknown, seed: unknown) {
  const f = key(form);
  const s = key(seed);
  useEffect(() => {
    report(seed !== null && seed !== undefined && f !== s);
  }, [f, s]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * LIVE-18: a page's error message, remembering where it came from. A quiet
 * refresh that worked calls `clearLoadError()`, which clears an error from
 * loading but never one from the person's own action (a refused save stays
 * until they act again, when the action clears or replaces it).
 */
export function usePageError<E = string>() {
  const [state, setState] = useState<{ value: E; from: 'load' | 'action' } | null>(null);
  const setLoadError = useCallback((value: E | null) => setState(value === null ? null : { value, from: 'load' }), []);
  const setActionError = useCallback((value: E | null) => setState(value === null ? null : { value, from: 'action' }), []);
  const clearLoadError = useCallback(() => setState((s) => (s?.from === 'load' ? null : s)), []);
  return { error: state ? state.value : null, setLoadError, setActionError, clearLoadError };
}
