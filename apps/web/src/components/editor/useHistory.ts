'use client';

import { useCallback, useState } from 'react';

/**
 * PW-215: undo and redo for the page being edited. Each change is a step;
 * changes in the same group (typing in one field) within GROUP_MS of each
 * other share a step, so undo takes back a word or a sentence, not a letter.
 */
export const GROUP_MS = 1000;
export const MAX_STEPS = 100;

interface State<T> {
  past: T[];
  present: T | null;
  future: T[];
  group: string | null;
  at: number;
}

export interface History<T> {
  value: T | null;
  /** A change; pass a group to merge it with the last change of the same group made just before. */
  set(next: T, group?: string): void;
  /** Starts over with a value (another page, or discarding): no undo across it. */
  reset(value: T | null): void;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
}

export function useHistory<T>(now: () => number = Date.now): History<T> {
  const [s, setS] = useState<State<T>>({ past: [], present: null, future: [], group: null, at: 0 });

  const set = useCallback(
    (next: T, group?: string) =>
      setS((cur) => {
        const t = now();
        if (cur.present === null) return { past: [], present: next, future: [], group: group ?? null, at: t };
        const merge = group !== undefined && group === cur.group && t - cur.at < GROUP_MS;
        const past = merge ? cur.past : [...cur.past, cur.present].slice(-MAX_STEPS);
        return { past, present: next, future: [], group: group ?? null, at: t };
      }),
    [now],
  );
  const reset = useCallback((value: T | null) => setS({ past: [], present: value, future: [], group: null, at: 0 }), []);
  const undo = useCallback(
    () =>
      setS((cur) => {
        if (!cur.past.length || cur.present === null) return cur;
        return { past: cur.past.slice(0, -1), present: cur.past[cur.past.length - 1], future: [cur.present, ...cur.future], group: null, at: 0 };
      }),
    [],
  );
  const redo = useCallback(
    () =>
      setS((cur) => {
        if (!cur.future.length || cur.present === null) return cur;
        return { past: [...cur.past, cur.present], present: cur.future[0], future: cur.future.slice(1), group: null, at: 0 };
      }),
    [],
  );

  return { value: s.present, set, reset, undo, redo, canUndo: s.past.length > 0, canRedo: s.future.length > 0 };
}
