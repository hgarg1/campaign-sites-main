/**
 * LIVE-7 / LIVE-8: the live resource hook (quiet refreshes, held edits) and
 * the dirty flag forms report to it.
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CADENCE_MS, resetLiveForTests } from '@/lib/live';
import { useLiveResource, type LiveResource, type ResourceLive } from '@/lib/live/resource';
import { useReportDirty } from '@/lib/live/form';

let root: Root;
let host: HTMLDivElement;
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });

type Row = { name: string; status?: string };
let answer: { status: number; body: unknown };
const fetchMock = jest.fn(async () => ({
  ok: answer.status >= 200 && answer.status < 300,
  status: answer.status,
  json: async () => answer.body,
}));

let seen: LiveResource<Row | null>;
function Probe({ live }: { live?: ResourceLive }) {
  seen = useLiveResource<Row | null>('/api/thing', null, undefined, live);
  return null;
}
const render = async (el: React.ReactElement) => act(async () => root.render(el));
const tick = async () => act(async () => void jest.advanceTimersByTime(CADENCE_MS.normal));

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Math, 'random').mockReturnValue(0);
  resetLiveForTests();
  answer = { status: 200, body: { name: 'first' } };
  fetchMock.mockClear();
  (global as unknown as { fetch: unknown }).fetch = fetchMock;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useLiveResource', () => {
  it('refused on its first load: does not keep asking (nothing to follow, and each refusal costs the server)', async () => {
    answer = { status: 403, body: { error: 'Insufficient permissions' } };
    await render(<Probe />);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 6; i++) await act(async () => void jest.advanceTimersByTime(CADENCE_MS.maxBackoff));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen.error?.message).toBe('Insufficient permissions');
  });

  it('refused after it was shown (access changed): keeps checking each minute, and follows again when access returns (LIVE-14)', async () => {
    await render(<Probe />);
    answer = { status: 403, body: { error: 'Insufficient permissions' } };
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => void jest.advanceTimersByTime(CADENCE_MS.maxBackoff));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(seen.data).toEqual({ name: 'first' });
    answer = { status: 200, body: { name: 'back' } };
    await act(async () => void jest.advanceTimersByTime(CADENCE_MS.maxBackoff));
    expect(seen.data).toEqual({ name: 'back' });
  });

  it('loads, then shows a change made elsewhere on the next refresh', async () => {
    await render(<Probe />);
    expect(seen.data).toEqual({ name: 'first' });
    answer.body = { name: 'second' };
    await tick();
    expect(seen.data).toEqual({ name: 'second' });
  });

  it('keeps the shown object when the answer is the same, so nothing under it re-renders or reseeds', async () => {
    await render(<Probe />);
    const before = seen.data;
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(seen.data).toBe(before);
  });

  it('holds a change aside under edits, says so, and shows it when asked', async () => {
    await render(<Probe live={{ hold: true }} />);
    answer.body = { name: 'theirs' };
    await tick();
    expect(seen.data).toEqual({ name: 'first' });
    expect(seen.changedElsewhere).toBe(true);
    await act(async () => seen.takeLatest());
    expect(seen.data).toEqual({ name: 'theirs' });
    expect(seen.changedElsewhere).toBe(false);
  });

  it('says nothing under edits when nothing changed', async () => {
    await render(<Probe live={{ hold: true }} />);
    await tick();
    expect(seen.changedElsewhere).toBe(false);
  });

  it('shows the held change once the edits end', async () => {
    await render(<Probe live={{ hold: true }} />);
    answer.body = { name: 'theirs' };
    await tick();
    await render(<Probe live={{ hold: false }} />);
    expect(seen.data).toEqual({ name: 'theirs' });
    expect(seen.changedElsewhere).toBe(false);
  });

  it('a save (setData) drops what was held', async () => {
    await render(<Probe live={{ hold: true }} />);
    answer.body = { name: 'theirs' };
    await tick();
    await act(async () => seen.setData({ name: 'mine, saved' }));
    await render(<Probe live={{ hold: false }} />);
    expect(seen.data).toEqual({ name: 'mine, saved' });
  });

  it('holdOn: only a change to what the form edits is held; other fields keep following', async () => {
    const holdOn = (r: Row | null) => ({ name: r?.name });
    answer.body = { name: 'first', status: 'BUILDING' };
    await render(<Probe live={{ hold: true, holdOn }} />);
    answer.body = { name: 'first', status: 'PUBLISHED' };
    await tick();
    expect(seen.data).toEqual({ name: 'first', status: 'PUBLISHED' });
    expect(seen.changedElsewhere).toBe(false);
    answer.body = { name: 'theirs', status: 'PUBLISHED' };
    await tick();
    expect(seen.data?.name).toBe('first');
    expect(seen.changedElsewhere).toBe(true);
  });

  it('refetch after its own action is quiet (no loading state) and shows the answer', async () => {
    await render(<Probe />);
    answer.body = { name: 'after my action' };
    const p = seen.refetch();
    const loadingSeen = seen.loading;
    await act(async () => p);
    expect(loadingSeen).toBe(false);
    expect(seen.loading).toBe(false);
    expect(seen.data).toEqual({ name: 'after my action' });
  });

  it('refetch keeps a form’s edits held when what it edits changed (only a save replaces them)', async () => {
    await render(<Probe live={{ hold: true, holdOn: (r: Row | null) => ({ name: r?.name }) }} />);
    answer.body = { name: 'theirs', status: 'LOGGED' };
    await act(async () => seen.refetch());
    expect(seen.data).toEqual({ name: 'first' });
    expect(seen.changedElsewhere).toBe(true);
  });

  it('a retry after a failed first load ends loading and shows the answer', async () => {
    answer = { status: 500, body: { error: 'down' } };
    await render(<Probe />);
    expect(seen.loading).toBe(false);
    expect(seen.error?.message).toBe('down');
    answer = { status: 200, body: { name: 'back' } };
    await act(async () => seen.refetch());
    expect(seen.data).toEqual({ name: 'back' });
    expect(seen.loading).toBe(false);
  });

  it('a link that never worked is not reported gone; a resource that was there is', async () => {
    const onGone = jest.fn();
    answer = { status: 404, body: {} };
    await render(<Probe live={{ onGone }} />);
    await tick();
    expect(onGone).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    resetLiveForTests();
    answer = { status: 200, body: { name: 'here' } };
    await render(<Probe live={{ onGone }} />);
    answer = { status: 404, body: {} };
    await tick();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('reload (a change made elsewhere) keeps a held form held', async () => {
    await render(<Probe live={{ hold: true }} />);
    answer.body = { name: 'theirs' };
    await act(async () => seen.reload());
    expect(seen.data).toEqual({ name: 'first' });
    expect(seen.changedElsewhere).toBe(true);
  });

  it('an older refresh landing after a save does not undo it', async () => {
    let release: (v: unknown) => void = () => undefined;
    await render(<Probe />);
    // A refresh starts and waits on the network…
    fetchMock.mockImplementationOnce(() => new Promise((r) => (release = r)) as never);
    const p = act(async () => void jest.advanceTimersByTime(CADENCE_MS.normal));
    await p;
    // …the person saves; the save's answer is shown…
    await act(async () => seen.setData({ name: 'saved' }));
    // …then the older answer lands.
    await act(async () => release({ ok: true, status: 200, json: async () => ({ name: 'stale' }) }));
    expect(seen.data).toEqual({ name: 'saved' });
  });

  it('a failed first load recovers on the next refresh', async () => {
    answer = { status: 500, body: {} };
    await render(<Probe />);
    expect(seen.error).not.toBeNull();
    answer = { status: 200, body: { name: 'back' } };
    await tick();
    expect(seen.data).toEqual({ name: 'back' });
    expect(seen.error).toBeNull();
  });

  it('keeps what it shows when a refresh fails, and stops once signed out', async () => {
    await render(<Probe />);
    answer = { status: 401, body: {} };
    await tick();
    expect(seen.data).toEqual({ name: 'first' });
    expect(seen.error).toBeNull();
    const calls = fetchMock.mock.calls.length;
    await tick();
    await tick();
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('a failed first load is an error the page shows', async () => {
    answer = { status: 500, body: {} };
    await render(<Probe />);
    expect(seen.error?.message).toBe('HTTP 500');
    expect(seen.loading).toBe(false);
  });
});

describe('useReportDirty', () => {
  let dirty = false;
  let setText: (v: string) => void;
  function Form({ seed }: { seed: { text: string } | null }) {
    const [text, set] = useState(seed?.text ?? '');
    setText = set;
    useReportDirty((d) => (dirty = d), { text }, seed ? { text: seed.text } : null);
    return null;
  }

  it('is dirty only while the form differs from its seed', async () => {
    await render(<Form seed={{ text: 'a' }} />);
    expect(dirty).toBe(false);
    await act(async () => setText('ab'));
    expect(dirty).toBe(true);
    await act(async () => setText('a'));
    expect(dirty).toBe(false);
  });

  it('is never dirty before there is a seed', async () => {
    await render(<Form seed={null} />);
    await act(async () => setText('typed'));
    expect(dirty).toBe(false);
  });
});
