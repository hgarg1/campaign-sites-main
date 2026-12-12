'use client';

/**
 * LIVE-8: a form on live data. `useDirty` reports whether the form's values
 * differ from what it was seeded with, for the resource's `hold` (so a change
 * made elsewhere is held aside, not typed over). One render behind, which is
 * all a hold needs.
 */
import { useEffect, useState } from 'react';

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
