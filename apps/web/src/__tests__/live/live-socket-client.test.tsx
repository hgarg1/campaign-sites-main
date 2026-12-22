/**
 * PUSH-4: the tab's live socket. A change heard on it refreshes the pages that listen for it; the
 * safety poll relaxes while it's up and returns when it drops; it reconnects as each close asks,
 * and catches up once after a gap.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CADENCE_MS, CONNECTED_MS, MIN_GAP_MS, resetLiveForTests, useLiveRefresh, type LiveOptions } from '@/lib/live';
import { SOCKET_MS, liveSocketState, liveTopicRefused, resetLiveSocketForTests } from '@/lib/live/socket';
import { topics } from '@/lib/live-topics';

class FakeWebSocket {
  static all: FakeWebSocket[] = [];
  sent: unknown[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  closedWith: number | null = null;
  constructor(readonly url: string) {
    FakeWebSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close(code: number) {
    this.closedWith = code;
  }
  // From the server:
  ready() {
    this.onmessage?.({ data: JSON.stringify({ ready: true }) });
  }
  changed(...t: string[]) {
    this.onmessage?.({ data: JSON.stringify({ changed: t }) });
  }
  refused(...t: string[]) {
    this.onmessage?.({ data: JSON.stringify({ refused: t }) });
  }
  drop(code: number) {
    this.onclose?.({ code });
  }
}
const last = () => FakeWebSocket.all[FakeWebSocket.all.length - 1];

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let hidden = false;
const ticketStatus = { value: 200 };
const mockFetch = jest.fn(async () => ({
  status: ticketStatus.value,
  ok: ticketStatus.value === 200,
  json: async () => ({ ticket: 'T'.repeat(32), expiresIn: 60 }),
}));
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });

function Probe({ refresh, opts }: { refresh: () => unknown; opts?: LiveOptions }) {
  useLiveRefresh(refresh, opts);
  return null;
}
const render = async (el: React.ReactElement) => act(async () => root.render(el));
const flush = async () => act(async () => undefined);
const advance = async (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
/** Time passing with the server saying it's alive every 25 s, as it does. */
async function aliveFor(ms: number) {
  for (let left = ms; left > 0; left -= 25_000) {
    await advance(Math.min(25_000, left));
    const ws = last();
    if (ws) await act(async () => ws.onmessage?.({ data: JSON.stringify({ alive: true }) }));
  }
}
async function connected(ws = last()) {
  await act(async () => ws.ready());
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Math, 'random').mockReturnValue(0);
  hidden = false;
  ticketStatus.value = 200;
  FakeWebSocket.all = [];
  mockFetch.mockClear();
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket;
  (globalThis as unknown as { fetch: unknown }).fetch = mockFetch;
  resetLiveForTests();
  resetLiveSocketForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
  jest.restoreAllMocks();
  delete (globalThis as unknown as { WebSocket?: unknown }).WebSocket;
  delete (globalThis as unknown as { fetch?: unknown }).fetch;
});

it('opens one socket for the tab with a ticket, never the session, and listens for every topic on the page', async () => {
  await render(
    <>
      <Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />
      <Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions, topics.addition('a1')] }} />
      <Probe refresh={jest.fn()} />
    </>,
  );
  await flush();
  expect(mockFetch).toHaveBeenCalledTimes(1);
  expect(mockFetch).toHaveBeenCalledWith('/api/live/ticket', expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
  expect(FakeWebSocket.all).toHaveLength(1);
  expect(last().url).toBe(`ws://${window.location.host}/api/live/socket?ticket=${'T'.repeat(32)}`);
  await connected();
  expect(liveSocketState()).toBe('live');
  expect(last().sent).toEqual([{ subscribe: ['site:w1:additions', 'addition:a1'] }]);
});

it('PUSH-12: listening changes within SOCKET_MS.sync go out as one message, however many hooks leave and arrive', async () => {
  const page = (ids: string[]) => (
    <>
      {ids.map((id) => (
        <Probe key={id} refresh={jest.fn()} opts={{ topics: [topics.site(id).build, topics.site(id).releases] }} />
      ))}
    </>
  );
  await render(page(['a', 'b', 'c']));
  await flush();
  await connected();
  expect(last().sent).toHaveLength(1);
  // A dozen hooks leave and a dozen arrive (the server takes at most 8 messages waiting), and 'c'
  // is on both pages: nothing is said about it.
  await render(page(['c', ...Array.from({ length: 12 }, (_, i) => `n${i}`)]));
  // More arrive a step later, as a page's hooks do once its first load is in.
  await advance(100);
  await render(page(['c', ...Array.from({ length: 13 }, (_, i) => `n${i}`)]));
  expect(last().sent).toHaveLength(1);
  await advance(SOCKET_MS.sync);
  expect(last().sent).toHaveLength(2);
  const msg = last().sent[1] as { unsubscribe: string[]; subscribe: string[] };
  expect(new Set(msg.unsubscribe)).toEqual(new Set(['site:a:build', 'site:a:releases', 'site:b:build', 'site:b:releases']));
  expect(msg.subscribe).toHaveLength(26);
  expect(msg.subscribe).not.toContain('site:c:build');

  // A topic dropped and taken up again within the window: no message at all.
  await render(page(['c', 'n0']));
  await render(page(['c', ...Array.from({ length: 13 }, (_, i) => `n${i}`)]));
  await advance(SOCKET_MS.sync);
  expect(last().sent).toHaveLength(2);
});

it('a change heard refreshes only the pages listening for it, after the minimum gap', async () => {
  const team = jest.fn();
  const build = jest.fn();
  await render(
    <>
      <Probe refresh={team} opts={{ topics: [topics.site('w1').additions] }} />
      <Probe refresh={build} opts={{ topics: [topics.addition('a1')] }} />
    </>,
  );
  await flush();
  await connected();
  await advance(MIN_GAP_MS);
  await act(async () => last().changed('site:w1:additions'));
  await flush();
  expect(team).toHaveBeenCalledTimes(1);
  expect(build).not.toHaveBeenCalled();
  // The whole website changing reaches its additions too.
  await advance(MIN_GAP_MS);
  await act(async () => last().changed('site:w1'));
  await flush();
  expect(team).toHaveBeenCalledTimes(2);
});

it('relaxes the safety poll while connected, and returns to the full cadence when it drops', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  // The first poll was set before the socket came up; the next ones are relaxed.
  await advance(CADENCE_MS.normal);
  expect(refresh).toHaveBeenCalledTimes(1);
  await advance(CADENCE_MS.normal * 2);
  expect(refresh).toHaveBeenCalledTimes(1);
  await advance(CONNECTED_MS.normal - CADENCE_MS.normal * 2);
  expect(refresh).toHaveBeenCalledTimes(2);
  // The socket drops (a network blip): the normal cadence again, at once.
  await act(async () => last().drop(1006));
  await advance(CADENCE_MS.normal);
  expect(refresh).toHaveBeenCalledTimes(3);
});

it('keeps the full cadence while connected for a page listening for a topic not published (PUSH-12: NOT_PUBLISHED)', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions, topics.admin.logs] }} />);
  await flush();
  await connected();
  for (let i = 0; i < 3; i += 1) await advance(CADENCE_MS.normal);
  expect(refresh).toHaveBeenCalledTimes(3);
});

it('PUSH-12: relax: false keeps the full cadence while connected, and still refreshes for a change heard', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.org('o1').hierarchy], relax: false }} />);
  await flush();
  await connected();
  expect(last().sent).toEqual([{ subscribe: ['org:o1:hierarchy'] }]);
  for (let i = 0; i < 3; i += 1) await advance(CADENCE_MS.normal);
  expect(refresh).toHaveBeenCalledTimes(3);
  await advance(MIN_GAP_MS);
  await act(async () => last().changed('org:o1:hierarchy'));
  expect(refresh).toHaveBeenCalledTimes(4);
});

describe('Phase 4 audit fixes (PUSH-12)', () => {
  it('a topic the server refused keeps the full cadence; asked once more after 30 s, and taken if the server stays quiet', async () => {
    const refresh = jest.fn();
    await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w2').additions] }} />);
    await flush();
    await connected();
    await act(async () => last().refused('site:w2:additions'));
    expect(liveTopicRefused('site:w2:additions')).toBe(true);
    const sent = last().sent.length;
    // The normal cadence, not the relaxed minute.
    await advance(CADENCE_MS.normal);
    await advance(CADENCE_MS.normal);
    expect(refresh).toHaveBeenCalledTimes(2);
    // 30 s on (SOCKET_MS.refusedRetry), asked again.
    expect(SOCKET_MS.refusedRetry).toBe(CADENCE_MS.normal * 2);
    expect(last().sent.slice(sent)).toEqual([{ subscribe: ['site:w2:additions'] }]);
    await aliveFor(SOCKET_MS.refusedSettle);
    expect(liveTopicRefused('site:w2:additions')).toBe(false);
    // Taken: relaxed again. The poll already set (at 30 s) runs at 45 s; the next waits the minute.
    expect(refresh).toHaveBeenCalledTimes(2);
    await aliveFor(CADENCE_MS.normal - SOCKET_MS.refusedSettle);
    expect(refresh).toHaveBeenCalledTimes(3);
    await aliveFor(CONNECTED_MS.normal - 1_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    await aliveFor(1_000);
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('refused again it stays refused, and isn’t asked a third time on the same socket; a new socket forgets it', async () => {
    await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.org('o9').team, topics.admin.jobs] }} />);
    await flush();
    await connected();
    await act(async () => last().refused('org:o9:team', 'admin:jobs'));
    const sent = last().sent.length;
    await aliveFor(SOCKET_MS.refusedRetry);
    // Only the org: a new membership could explain it; an admin topic can't change on this socket.
    expect(last().sent.slice(sent)).toEqual([{ subscribe: ['org:o9:team'] }]);
    await act(async () => last().refused('org:o9:team'));
    await aliveFor(SOCKET_MS.refusedRetry * 3);
    expect(last().sent).toHaveLength(sent + 1);
    expect(liveTopicRefused('org:o9:team')).toBe(true);
    await act(async () => last().drop(4000));
    await advance(SOCKET_MS.jitter);
    await flush();
    await connected();
    expect(liveTopicRefused('org:o9:team')).toBe(false);
    expect(liveTopicRefused('admin:jobs')).toBe(false);
  });

  it('the first subscribe to a socket listening for nothing goes at once', async () => {
    await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
    await flush();
    await connected();
    await render(<></>);
    await advance(SOCKET_MS.sync);
    expect(last().sent.at(-1)).toEqual({ unsubscribe: ['site:w1:additions'] });
    await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w2').additions] }} />);
    await advance(0);
    expect(last().sent.at(-1)).toEqual({ subscribe: ['site:w2:additions'] });
  });

  it('splits frames over 12 KB, every unsubscribe first', async () => {
    const long = (p: string) => Array.from({ length: 150 }, (_, i) => topics.addition(`${p}${'c'.repeat(90)}${i}`));
    await render(<Probe refresh={jest.fn()} opts={{ topics: long('a') }} />);
    await flush();
    await connected();
    expect(last().sent.length).toBeGreaterThan(1);
    const before = last().sent.length;
    await render(<Probe refresh={jest.fn()} opts={{ topics: long('b') }} />);
    await advance(SOCKET_MS.sync);
    const frames = last().sent.slice(before) as Record<string, string[]>[];
    expect(frames.length).toBeGreaterThan(2);
    expect(frames.every((m) => JSON.stringify(m).length <= 12_000)).toBe(true);
    const firstSub = frames.findIndex((m) => 'subscribe' in m);
    expect(frames.slice(firstSub).some((m) => 'unsubscribe' in m)).toBe(false);
    expect(frames.flatMap((m) => m.subscribe ?? [])).toEqual(long('b'));
    expect(new Set(frames.flatMap((m) => m.unsubscribe ?? []))).toEqual(new Set(long('a')));
  });

  it('after the bus went down (1013) it waits 30 s and up to 30 s more, at random', async () => {
    await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
    await flush();
    await connected();
    jest.spyOn(Math, 'random').mockReturnValue(1);
    await act(async () => last().drop(1013));
    await advance(SOCKET_MS.busDown + SOCKET_MS.busDownSpread - 1);
    expect(FakeWebSocket.all).toHaveLength(1);
    await advance(1);
    await flush();
    expect(FakeWebSocket.all).toHaveLength(2);
  });
});

it('a drop never pushes back a refresh already owed', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  await advance(MIN_GAP_MS);
  await act(async () => last().changed('site:w1:additions'));
  expect(refresh).toHaveBeenCalledTimes(1);
  // Heard again inside the minimum gap: owed, due when the gap ends.
  await act(async () => last().changed('site:w1:additions'));
  await act(async () => last().drop(1006));
  await advance(MIN_GAP_MS);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('a page listening only for topics not published opens no socket', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.admin.logs, topics.admin.analytics] }} />);
  await flush();
  expect(mockFetch).not.toHaveBeenCalled();
  await advance(CADENCE_MS.normal);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('a socket that hears nothing for a minute is taken for dead: the full cadence, and a new one', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  // Alive messages keep it.
  await advance(SOCKET_MS.silence - 1);
  await act(async () => last().onmessage?.({ data: JSON.stringify({ alive: true }) }));
  await advance(SOCKET_MS.silence - 1);
  expect(liveSocketState()).toBe('live');
  await advance(1);
  expect(liveSocketState()).not.toBe('live');
  expect(last().closedWith).toBe(1000);
  await advance(SOCKET_MS.backoffMin);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(2);
});

it('a page without topics keeps its own cadence and opens no socket', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} />);
  await flush();
  expect(mockFetch).not.toHaveBeenCalled();
  await advance(CADENCE_MS.normal);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('after a gap it reconnects and catches up once; a renew (4000) reconnects at once', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  const first = last();
  await act(async () => first.drop(1006));
  // Backs off a second, plus up to 3 s of jitter (0 here).
  await advance(SOCKET_MS.backoffMin);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(2);
  await advance(MIN_GAP_MS);
  await connected();
  await flush();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(last().sent).toEqual([{ subscribe: ['site:w1:additions'] }]);
  await act(async () => last().drop(4000));
  await advance(0);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(3);
});

it('signed out (4401) it stops for good, each page loading once to find out; the bus down (1013) it waits 30 s', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  await act(async () => last().drop(1013));
  await advance(SOCKET_MS.busDown - 1);
  expect(FakeWebSocket.all).toHaveLength(1);
  await advance(1);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(2);
  await connected();
  const before = refresh.mock.calls.length;
  await act(async () => last().drop(4401));
  // Within the page's minimum gap, not its cadence.
  await advance(MIN_GAP_MS);
  await flush();
  expect(refresh.mock.calls.length).toBeGreaterThan(before);
  await advance(SOCKET_MS.off * 2);
  expect(FakeWebSocket.all).toHaveLength(2);
  expect(liveSocketState()).toBe('off');
});

it('live updates off here (503): no socket, the page polls, and it asks again later', async () => {
  ticketStatus.value = 503;
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(0);
  await advance(CADENCE_MS.normal);
  expect(refresh).toHaveBeenCalledTimes(1);
  ticketStatus.value = 200;
  await advance(SOCKET_MS.off);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(1);
});

it('a ticket refused for want of a session (401) means no socket and no retrying', async () => {
  ticketStatus.value = 401;
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await advance(SOCKET_MS.off * 2);
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('hidden for 5 minutes it closes; shown again it reopens, with no catch-up on top of the page\'s own', async () => {
  const refresh = jest.fn();
  await render(<Probe refresh={refresh} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  hidden = true;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await advance(SOCKET_MS.hidden);
  expect(last().closedWith).toBe(1000);
  expect(liveSocketState()).toBe('off');
  const before = refresh.mock.calls.length;
  hidden = false;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await flush();
  expect(FakeWebSocket.all).toHaveLength(2);
  await connected();
  expect(liveSocketState()).toBe('live');
  await advance(MIN_GAP_MS);
  // The page's own refresh on coming back, and nothing more.
  expect(refresh.mock.calls.length - before).toBe(1);
});

it('hidden and shown again within 5 minutes it keeps its socket', async () => {
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  hidden = true;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await aliveFor(SOCKET_MS.hidden - 1);
  hidden = false;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await aliveFor(SOCKET_MS.hidden);
  expect(FakeWebSocket.all).toHaveLength(1);
  expect(last().closedWith).toBeNull();
});

it('access changed (4403): a new ticket soon, which says what may be heard now', async () => {
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  await act(async () => last().drop(4403));
  await advance(SOCKET_MS.jitter / 3);
  await flush();
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(FakeWebSocket.all).toHaveLength(2);
});

it('a renew (4000) from a socket that never came up backs off instead of looping', async () => {
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await act(async () => last().drop(4000));
  await advance(0);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(1);
  await advance(SOCKET_MS.backoffMin);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(2);
});

it('the wait the bus asked for holds when the tab is shown again or a page arrives', async () => {
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await connected();
  await act(async () => last().drop(1013));
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await render(
    <>
      <Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />
      <Probe refresh={jest.fn()} opts={{ topics: [topics.addition('a1')] }} />
    </>,
  );
  await flush();
  expect(mockFetch).toHaveBeenCalledTimes(1);
  await advance(SOCKET_MS.busDown);
  await flush();
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it('backs off further with each failure, and starts over once connected', async () => {
  ticketStatus.value = 500;
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await advance(SOCKET_MS.backoffMin);
  await flush();
  expect(mockFetch).toHaveBeenCalledTimes(2);
  await advance(SOCKET_MS.backoffMin * 2 - 1);
  await flush();
  expect(mockFetch).toHaveBeenCalledTimes(2);
  ticketStatus.value = 200;
  await advance(1);
  await flush();
  await connected();
  await act(async () => last().drop(1006));
  await advance(SOCKET_MS.backoffMin);
  await flush();
  expect(FakeWebSocket.all).toHaveLength(2);
});

it('after a sign-out stop, a page arriving later (a sign-in in this tab) tries again', async () => {
  ticketStatus.value = 401;
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  await render(<></>);
  ticketStatus.value = 200;
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await flush();
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(FakeWebSocket.all).toHaveLength(1);
});

it('opens no socket when everyone left while the ticket was on its way', async () => {
  let release: () => void = () => undefined;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ status: 200, ok: true, json: async () => ({ ticket: 'T'.repeat(32), expiresIn: 60 }) });
      }),
  );
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await render(<></>);
  await act(async () => release());
  await flush();
  expect(FakeWebSocket.all).toHaveLength(0);
  expect(liveSocketState()).toBe('off');
});

it('with nothing listening it closes after a short wait, and unsubscribes what is no longer wanted', async () => {
  await render(
    <>
      <Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />
      <Probe refresh={jest.fn()} opts={{ topics: [topics.addition('a1')] }} />
    </>,
  );
  await flush();
  await connected();
  await render(<Probe refresh={jest.fn()} opts={{ topics: [topics.site('w1').additions] }} />);
  await advance(SOCKET_MS.sync);
  expect(last().sent.at(-1)).toEqual({ unsubscribe: ['addition:a1'] });
  await render(<></>);
  await advance(SOCKET_MS.idle);
  expect(last().closedWith).toBe(1000);
});
