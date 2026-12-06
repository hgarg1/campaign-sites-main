/**
 * @jest-environment node
 *
 * PW-215: the editor's undo and redo.
 */
import { emptyHistory, GROUP_MS, historyReducer, MAX_STEPS, type HistoryAction, type HistoryState } from '@/components/editor/useHistory';

const run = (actions: HistoryAction<string>[], from: HistoryState<string> = emptyHistory<string>()) => actions.reduce(historyReducer, from);
const set = (value: string, at: number, group?: string): HistoryAction<string> => ({ type: 'set', value, at, group });

describe('editor history', () => {
  it('undoes and redoes step by step; a new change drops the redo steps', () => {
    let h = run([{ type: 'reset', value: 'a' }, set('b', 1), set('c', 2)]);
    expect(h.present).toBe('c');
    h = run([{ type: 'undo' }, { type: 'undo' }], h);
    expect(h.present).toBe('a');
    h = run([{ type: 'undo' }], h);
    expect(h.present).toBe('a');
    h = run([{ type: 'redo' }], h);
    expect(h.present).toBe('b');
    h = run([set('d', 3)], h);
    expect(h.future).toEqual([]);
    expect(h.past).toEqual(['a', 'b']);
  });

  it('makes quick typing in one field one step, and a pause or another field a new one', () => {
    let h = run([{ type: 'reset', value: '' }, set('H', 0, 'f1'), set('He', 300, 'f1'), set('Hel', 600, 'f1')]);
    expect(h.past).toEqual(['']);
    h = run([set('Hell', 600 + GROUP_MS, 'f1')], h);
    expect(h.past).toEqual(['', 'Hel']);
    h = run([set('Hell!', 600 + GROUP_MS + 10, 'f2')], h);
    expect(h.past).toEqual(['', 'Hel', 'Hell']);
    // An ungrouped change (a move, an AI action) is always its own step.
    h = run([set('x', 600 + GROUP_MS + 20), set('y', 600 + GROUP_MS + 30)], h);
    expect(h.past.slice(-2)).toEqual(['Hell!', 'x']);
  });

  it('starts over on reset and keeps at most MAX_STEPS', () => {
    let h = run([{ type: 'reset', value: '0' }, ...Array.from({ length: MAX_STEPS + 20 }, (_, i) => set(String(i + 1), i * 10))]);
    expect(h.past).toHaveLength(MAX_STEPS);
    h = run([{ type: 'reset', value: 'page 2' }], h);
    expect(h).toMatchObject({ past: [], present: 'page 2', future: [] });
  });
});
