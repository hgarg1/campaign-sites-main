'use client';

import { useCallback, useState } from 'react';

/**
 * PW-215: undo and redo for the page being edited. Each change is a step;
 * changes in the same group (typing in one field) within GROUP_MS of each
 * other share a step, so undo takes back a word or a sentence, not a letter.
 */
export const GROUP_MS = 1000;
export const MAX_STEPS = 100;

export interface HistoryState<T> {
  past: T[];
  present: T | null;
  future: T[];
  group: string | null;
  at: number;
}

export type HistoryAction<T> =
  | { type: 'set'; value: T; group?: string; at: number }
  | { type: 'reset'; value: T | null }
  | { type: 'undo' }
  | { type: 'redo' };

export const emptyHistory = <T,>(): HistoryState<T> => ({ past: [], present: null, future: [], group: null, at: 0 });

export function historyReducer<T>(cur: HistoryState<T>, a: HistoryAction<T>): HistoryState<T> {
  switch (a.type) {
    case 'set': {
      if (cur.present === null) return { past: [], present: a.value, future: [], group: a.group ?? null, at: a.at };
      const merge = a.group !== undefined && a.group === cur.group && a.at - cur.at < GROUP_MS;
      const past = merge ? cur.past : [...cur.past, cur.present].slice(-MAX_STEPS);
      return { past, present: a.value, future: [], group: a.group ?? null, at: a.at };
    }
    case 'reset':
      return { ...emptyHistory<T>(), present: a.value };
    case 'undo':
      if (!cur.past.length || cur.present === null) return cur;
      return { past: cur.past.slice(0, -1), present: cur.past[cur.past.length - 1], future: [cur.present, ...cur.future], group: null, at: 0 };
    case 'redo':
      if (!cur.future.length || cur.present === null) return cur;
      return { past: [...cur.past, cur.present], present: cur.future[0], future: cur.future.slice(1), group: null, at: 0 };
  }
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
  const [s, setS] = useState<HistoryState<T>>(emptyHistory);
  const set = useCallback((value: T, group?: string) => setS((cur) => historyReducer(cur, { type: 'set', value, group, at: now() })), [now]);
  const reset = useCallback((value: T | null) => setS((cur) => historyReducer<T>(cur, { type: 'reset', value })), []);
  const undo = useCallback(() => setS((cur) => historyReducer(cur, { type: 'undo' })), []);
  const redo = useCallback(() => setS((cur) => historyReducer(cur, { type: 'redo' })), []);
  return { value: s.present, set, reset, undo, redo, canUndo: s.past.length > 0, canRedo: s.future.length > 0 };
}
