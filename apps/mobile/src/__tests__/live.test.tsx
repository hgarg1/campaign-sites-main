/**
 * PUSH-9 (docs/LIVE_PUSH_PLAN.md, Phase 3): the app's one live socket, with a
 * fake WebSocket and a fake AppState. A ticket under the session's bearer
 * token, then a socket that subscribes; a change heard refreshes only the
 * screens listening for it; the background closes it and the foreground
 * reconnects and refreshes once; a 4401 signs out as an API 401 does; a 4403
 * asks for a new ticket and rechecks admin access. And an admin screen's
 * loader: a quiet refresh for its topic, held while a sheet is open, and
 * "🟢 Live" while connected.
 */
import { Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { topics } from '@campaignsites/api-types/live-topics';
import { CADENCE_MS, MIN_GAP_MS, SOCKET_MS } from '@campaignsites/api-types/live-timing';
import { AsOf } from '@/components/AsOf';
import { createApi, type Api } from '@/lib/api';
import { useAdminLoad } from '@/lib/admin-load';
import { BACKGROUND_GRACE_MS, createLive, HEARD_MS, live, LIVE_GRACE_MS, MAX_TOPICS, socketUrl, SYNC_MS, type LiveSession, type SocketLike } from '@/lib/live';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
const mockGet = jest.fn();
const mockApi = { get: (...a: unknown[]) => mockGet(...a) };
jest.mock('@/lib/session', () => ({ useSession: () => ({ api: mockApi }) }));

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  sent: Record<string, unknown>[] = [];
  closed: { code?: number; reason?: string } | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
  /** The server says something. */
  says(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  /** The server closes it. */
  ends(code: number) {
    this.onclose?.({ code });
  }
}
const latest = () => FakeSocket.all[FakeSocket.all.length - 1];

function fakeAppState() {
  const subs = new Set<(s: string) => void>();
  return {
    currentState: 'active' as string,
    addEventListener: (_type: 'change', fn: (s: string) => void) => {
      subs.add(fn);
      return { remove: () => void subs.delete(fn) };
    },
    go(next: string) {
      this.currentState = next;
      subs.forEach((f) => f(next));
    },
  };
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, headers: { get: () => null } }) as unknown as Response;
const refused = (status: number) => ({ ok: false, status, json: async () => ({ error: 'Unauthorized' }), headers: { get: () => null } }) as unknown as Response;

/** A session whose API client is the app's own, over a fake fetch. */
function session(fetchImpl: jest.Mock, onSessionEnded = jest.fn()) {
  const api = createApi({ baseUrl: 'https://campaign-sites.com', getToken: () => 'tok-1', onSessionEnded, fetchImpl: fetchImpl as unknown as typeof fetch });
  const checkSession = jest.fn(async () => {
    try {
      await api.get('/api/auth/me');
      return true;
    } catch {
      return false;
    }
  });
  const s: LiveSession = { api, baseUrl: 'https://campaign-sites.com', checkSession };
  return { s, api, onSessionEnded, checkSession };
}

const tick = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

let ticketN = 0;
const ticketFetch = () =>
  jest.fn(async (url: string, _init?: RequestInit & { headers: Record<string, string> }) => {
    if (url.endsWith('/api/live/ticket')) return ok({ ticket: `T${++ticketN}`, expiresIn: 60 });
    if (url.endsWith('/api/auth/me')) return ok({ id: 'u1' });
    throw new Error(`unexpected ${url}`);
  });

beforeEach(() => {
  jest.useFakeTimers();
  FakeSocket.all = [];
  ticketN = 0;
  mockGet.mockReset();
});
afterEach(() => {
  live.dispose();
  jest.useRealTimers();
});

function setup() {
  const appState = fakeAppState();
  const l = createLive({ webSocket: () => FakeSocket, appState, random: () => 0 });
  return { l, appState };
}

describe('the app’s live socket', () => {
  it('asks for a ticket under the bearer token, then opens the socket on the API’s host and subscribes', async () => {
    const { l } = setup();
    const fetchImpl = ticketFetch();
    l.setSession(session(fetchImpl).s);
    l.listen([topics.admin.jobs, topics.admin.monitoring], jest.fn());
    await tick();

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://campaign-sites.com/api/live/ticket');
    expect(init?.method).toBe('POST');
    expect(init?.headers.authorization).toBe('Bearer tok-1');
    expect(FakeSocket.all).toHaveLength(1);
    // The ticket, never the token, in the address.
    expect(latest().url).toBe('wss://campaign-sites.com/api/live/socket?ticket=T1');
    expect(latest().url).not.toContain('tok-1');
    expect(l.state()).toBe('connecting');

    latest().says({ ready: true });
    expect(l.state()).toBe('live');
    expect(latest().sent).toEqual([{ subscribe: ['admin:jobs', 'admin:monitoring'] }]);

    // Screens arriving and leaving: the server hears what is wanted now, one message per SYNC_MS.
    const off = l.listen([topics.admin.user('u2')], jest.fn());
    expect(latest().sent).toHaveLength(1);
    await tick(SYNC_MS);
    expect(latest().sent.slice(1)).toEqual([{ subscribe: ['admin:user:u2'] }]);
    off();
    l.listen([topics.admin.user('u3')], jest.fn());
    await tick(SYNC_MS);
    expect(latest().sent.slice(2)).toEqual([{ unsubscribe: ['admin:user:u2'], subscribe: ['admin:user:u3'] }]);
    expect(socketUrl('http://10.0.2.2:3000/', 'a b')).toBe('ws://10.0.2.2:3000/api/live/socket?ticket=a%20b');
  });

  it('opens nothing while signed out, with nothing listening, or in the background', async () => {
    const { l, appState } = setup();
    const fetchImpl = ticketFetch();
    l.listen([topics.admin.jobs], jest.fn());
    await tick(60_000);
    expect(fetchImpl).not.toHaveBeenCalled();
    appState.go('background');
    l.setSession(session(fetchImpl).s);
    await tick(60_000);
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('a change heard refreshes only the screens listening for it', async () => {
    const { l } = setup();
    l.setSession(session(ticketFetch()).s);
    const builds = jest.fn();
    const user = jest.fn();
    const site = jest.fn();
    l.listen([topics.admin.jobs], builds);
    l.listen([topics.admin.user('u1')], user);
    l.listen([topics.site('w1').all], site);
    await tick();
    latest().says({ ready: true });

    latest().says({ changed: ['admin:jobs'] });
    expect(builds).toHaveBeenCalledTimes(1);
    expect(user).not.toHaveBeenCalled();
    // A part of a whole it listens for reaches it; a neighbour doesn't.
    latest().says({ changed: ['site:w1:build', 'admin:user:u10'] });
    expect(site).toHaveBeenCalledTimes(1);
    expect(user).not.toHaveBeenCalled();
    expect(builds).toHaveBeenCalledTimes(1);
  });

  it('the background closes it; the foreground reconnects with a new ticket and refreshes once', async () => {
    const { l, appState } = setup();
    const fetchImpl = ticketFetch();
    l.setSession(session(fetchImpl).s);
    const onChange = jest.fn();
    l.listen([topics.admin.jobs], onChange);
    await tick();
    const first = latest();
    first.says({ ready: true });

    appState.go('inactive'); // iOS's app switcher: nothing yet
    expect(first.closed).toBeNull();
    appState.go('background');
    // Not at once (a system dialog says "background" too): after the grace.
    expect(first.closed).toBeNull();
    await tick(BACKGROUND_GRACE_MS);
    expect(first.closed).toEqual({ code: 1000, reason: 'background' });
    expect(l.state()).toBe('off');
    await tick(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);

    appState.go('active');
    expect(onChange).toHaveBeenCalledTimes(1);
    await tick();
    expect(FakeSocket.all).toHaveLength(2);
    expect(latest().url).toContain('ticket=T2');
    latest().says({ ready: true });
    // No second catch-up on top of the one coming back gave.
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(latest().sent).toEqual([{ subscribe: ['admin:jobs'] }]);
  });

  it('after a drop it reconnects and catches up once; a renew (4000) reconnects within the jitter', async () => {
    const { l } = setup();
    l.setSession(session(ticketFetch()).s);
    const onChange = jest.fn();
    l.listen([topics.admin.jobs], onChange);
    await tick();
    latest().says({ ready: true });
    latest().ends(1006);
    await tick(SOCKET_MS.backoffMin);
    expect(FakeSocket.all).toHaveLength(2);
    latest().says({ ready: true });
    expect(onChange).toHaveBeenCalledTimes(1);
    latest().ends(4000);
    await tick(0);
    expect(FakeSocket.all).toHaveLength(3);
  });

  it('a 4401 stops it, refreshes each screen, and signs out as an API 401 does', async () => {
    const { l } = setup();
    const fetchImpl = ticketFetch();
    const { s, onSessionEnded, checkSession } = session(fetchImpl);
    l.setSession(s);
    const onChange = jest.fn();
    l.listen([topics.admin.jobs], onChange);
    await tick();
    latest().says({ ready: true });

    // The session was ended elsewhere: the server answers 401 from now on.
    fetchImpl.mockImplementation(async () => refused(401));
    latest().ends(4401);
    expect(onChange).toHaveBeenCalledTimes(1);
    await tick();
    expect(checkSession).toHaveBeenCalledTimes(1);
    expect(onSessionEnded).toHaveBeenCalledWith('tok-1');
    await tick(5 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('a 4401 for a session that still stands (a spent ticket) tries again, backing off', async () => {
    const { l } = setup();
    const { s, onSessionEnded } = session(ticketFetch());
    l.setSession(s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().ends(4401);
    await tick();
    expect(onSessionEnded).not.toHaveBeenCalled();
    await tick(SOCKET_MS.backoffMin);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('a 4403 asks for a new ticket, and each screen asks again what this admin may open', async () => {
    const { l } = setup();
    const fetchImpl = ticketFetch();
    l.setSession(session(fetchImpl).s);
    const recheck = jest.fn();
    const onChange = jest.fn();
    l.listen([topics.admin.jobs], onChange, recheck);
    await tick();
    latest().says({ ready: true });

    latest().ends(4403);
    expect(recheck).toHaveBeenCalledTimes(1);
    await tick(SOCKET_MS.jitter);
    expect(fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/api/live/ticket'))).toHaveLength(2);
    expect(latest().url).toContain('ticket=T2');
    latest().says({ ready: true });
    // Back after a close it didn't choose: one catch-up.
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('the bus down (1013) waits 30 s; live updates off (503) waits minutes', async () => {
    const { l } = setup();
    const fetchImpl = ticketFetch();
    l.setSession(session(fetchImpl).s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().ends(1013);
    await tick(SOCKET_MS.busDown - 1);
    expect(FakeSocket.all).toHaveLength(1);
    fetchImpl.mockImplementation(async () => refused(503));
    await tick(1);
    expect(FakeSocket.all).toHaveLength(1);
    fetchImpl.mockImplementation(ticketFetch());
    await tick(SOCKET_MS.off - 1);
    expect(FakeSocket.all).toHaveLength(1);
    await tick(1);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('signing out closes it; a late ticket for the old session opens nothing', async () => {
    const { l } = setup();
    let answer: (r: Response) => void = () => undefined;
    const fetchImpl = jest.fn(() => new Promise<Response>((r) => (answer = r)));
    l.setSession(session(fetchImpl).s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    l.setSession(null);
    answer(ok({ ticket: 'late' }));
    await tick(60_000);
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('a socket that hears nothing for a minute is taken for dead, and replaced', async () => {
    const { l } = setup();
    l.setSession(session(ticketFetch()).s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().says({ ready: true });
    await tick(SOCKET_MS.silence);
    expect(FakeSocket.all[0].closed).toEqual({ code: 1000, reason: 'silent' });
    await tick(SOCKET_MS.backoffMin);
    expect(FakeSocket.all).toHaveLength(2);
  });
});

type Builds = { n: number };

function BuildsScreen({ paused = false, onLoad }: { paused?: boolean; onLoad?: (r: ReturnType<typeof useAdminLoad<Builds>>) => void }) {
  const r = useAdminLoad<Builds>('/api/mobile/admin/builds?show=all', { topics: [topics.admin.jobs], paused });
  onLoad?.(r);
  return r.load.status === 'ready' ? (
    <>
      <Text>{`runs ${r.load.data.n}`}</Text>
      <AsOf loadedAt={r.load.loadedAt} live={r.live} />
    </>
  ) : null;
}

describe('an admin screen’s loader (useAdminLoad with topics)', () => {
  beforeEach(() => {
    (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
  });

  it('refreshes quietly for its topic, never sooner than the minimum gap, holds while a sheet is open, and says Live', async () => {
    let n = 0;
    mockGet.mockImplementation(async () => ({ n: ++n }));
    const post = jest.fn(async () => ({ ticket: 'T1' }));
    live.setSession({ api: { post } as unknown as Api, baseUrl: 'https://campaign-sites.com', checkSession: async () => true });
    const seen: { refreshing?: boolean } = {};
    const ui = (paused: boolean) => (
      <ThemeProvider>
        <BuildsScreen paused={paused} onLoad={(r) => (seen.refreshing = r.refreshing)} />
      </ThemeProvider>
    );
    const { rerender } = await render(ui(false));
    await tick();
    expect(await screen.findByText('runs 1')).toBeTruthy();
    expect(screen.getByText(/^As of /)).toBeTruthy();

    // Connected: every topic it hears is published, so it says Live.
    await act(async () => latest().says({ ready: true }));
    expect(screen.getByLabelText('Live. This screen updates on its own.')).toBeTruthy();
    expect(latest().sent).toEqual([{ subscribe: ['admin:jobs'] }]);

    // A change heard within the gap waits for it, then loads without a spinner.
    await act(async () => latest().says({ changed: ['admin:jobs'] }));
    expect(mockGet).toHaveBeenCalledTimes(1);
    await tick(MIN_GAP_MS);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('runs 2')).toBeTruthy();
    expect(seen.refreshing).toBe(false);
    // Another screen's topic does nothing here.
    await act(async () => latest().says({ changed: ['admin:users'] }));
    await tick(MIN_GAP_MS);
    expect(mockGet).toHaveBeenCalledTimes(2);

    // A sheet open: what is shown stays; the change heard meanwhile loads when it closes.
    await rerender(ui(true));
    await act(async () => latest().says({ changed: ['admin:jobs'] }));
    await tick(10_000);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(screen.getByText('runs 2')).toBeTruthy();
    await rerender(ui(false));
    await tick(MIN_GAP_MS);
    expect(mockGet).toHaveBeenCalledTimes(3);
    expect(await screen.findByText('runs 3')).toBeTruthy();

    // The socket gone: "As of" again.
    await act(async () => live.setSession(null));
    expect(screen.getByText(/^As of /)).toBeTruthy();
  });

  it('keeps what is shown when a quiet refresh fails', async () => {
    mockGet.mockResolvedValueOnce({ n: 1 }).mockRejectedValueOnce(new Error('Something went wrong on our side.'));
    live.setSession({ api: { post: async () => ({ ticket: 'T1' }) } as unknown as Api, baseUrl: 'https://campaign-sites.com', checkSession: async () => true });
    await render(
      <ThemeProvider>
        <BuildsScreen />
      </ThemeProvider>,
    );
    await tick();
    expect(await screen.findByText('runs 1')).toBeTruthy();
    await act(async () => latest().says({ ready: true }));
    await act(async () => latest().says({ changed: ['admin:jobs'] }));
    await tick(MIN_GAP_MS);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(screen.getByText('runs 1')).toBeTruthy();
    // What is shown is no longer known to be current: not "Live".
    expect(screen.queryByLabelText('Live. This screen updates on its own.')).toBeNull();
    expect(screen.getByText(/^As of /)).toBeTruthy();
  });
});

describe('Phase 3 audit fixes: the socket', () => {
  it('a renew (4000) keeps "live" through the reconnect; with no socket back within the grace, it says so', async () => {
    const { l } = setup();
    const fetchImpl = ticketFetch();
    l.setSession(session(fetchImpl).s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().says({ ready: true });
    const seen: string[] = [];
    l.onState(() => seen.push(l.state()));

    latest().ends(4000);
    expect(l.state()).toBe('live');
    await tick(0);
    expect(FakeSocket.all).toHaveLength(2);
    latest().says({ ready: true });
    // Never blinked to "As of".
    expect(seen).toEqual([]);

    // Dropped, and the network gone with it: "live" only for the grace.
    fetchImpl.mockImplementation(async () => {
      throw new TypeError('Network request failed');
    });
    latest().ends(1006);
    await tick(LIVE_GRACE_MS - 1);
    expect(l.state()).toBe('live');
    await tick(1);
    expect(l.state()).not.toBe('live');
    expect(seen).toHaveLength(1);
  });

  it('a 4403 before the socket was ready backs off as a failure does; after ready, a new ticket at once; the session asks again each time', async () => {
    const { l } = setup();
    const onAccessChanged = jest.fn();
    l.setSession({ ...session(ticketFetch()).s, onAccessChanged });
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().ends(4403);
    expect(onAccessChanged).toHaveBeenCalledTimes(1);
    await tick(SOCKET_MS.backoffMin - 1);
    expect(FakeSocket.all).toHaveLength(1);
    await tick(1);
    expect(FakeSocket.all).toHaveLength(2);
    latest().ends(4403);
    await tick(SOCKET_MS.backoffMin * 2 - 1);
    expect(FakeSocket.all).toHaveLength(2);
    await tick(1);
    expect(FakeSocket.all).toHaveLength(3);
    // One that worked: straight away (within the jitter, 0 here).
    latest().says({ ready: true });
    latest().ends(4403);
    await tick(0);
    expect(FakeSocket.all).toHaveLength(4);
    expect(onAccessChanged).toHaveBeenCalledTimes(3);
  });

  it('back from the background within the grace (an Android system dialog), the socket is still there', async () => {
    const { l, appState } = setup();
    const fetchImpl = ticketFetch();
    l.setSession(session(fetchImpl).s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    const first = latest();
    first.says({ ready: true });
    appState.go('background');
    await tick(BACKGROUND_GRACE_MS - 1);
    appState.go('active');
    await tick(30_000);
    expect(first.closed).toBeNull();
    expect(FakeSocket.all).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(l.state()).toBe('live');
  });

  it('screens coming and going together make one message; it never asks for more than the server allows', async () => {
    const { l } = setup();
    l.setSession(session(ticketFetch()).s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().says({ ready: true });
    const offs = [1, 2, 3, 4, 5].map((i) => l.listen([topics.admin.user(`u${i}`)], jest.fn()));
    offs[0]();
    offs[1]();
    await tick(SYNC_MS);
    expect(latest().sent.slice(1)).toEqual([{ subscribe: ['admin:user:u3', 'admin:user:u4', 'admin:user:u5'] }]);

    l.listen(
      Array.from({ length: 250 }, (_, i) => topics.admin.user(`x${i}`)),
      jest.fn(),
    );
    await tick(SYNC_MS);
    const on = new Set<string>();
    for (const m of latest().sent) {
      ((m.subscribe as string[]) ?? []).forEach((t) => on.add(t));
      ((m.unsubscribe as string[]) ?? []).forEach((t) => on.delete(t));
    }
    expect(on.size).toBe(MAX_TOPICS);
    expect(latest().sent).toHaveLength(3);
  });

  it('the phone’s clock set back neither stalls a reconnect the server asked to wait for, nor keeps a heard change heard', async () => {
    const { l, appState } = setup();
    l.setSession(session(ticketFetch()).s);
    const onChange = jest.fn();
    l.listen([topics.admin.jobs], onChange);
    await tick();
    latest().says({ ready: true });
    latest().says({ changed: ['admin:jobs'] });
    expect(onChange).toHaveBeenCalledTimes(1);

    jest.setSystemTime(Date.now() - 3_600_000);
    // A notification about it, long after: news again.
    await tick(HEARD_MS);
    l.deliverLocal(['admin:jobs']);
    expect(onChange).toHaveBeenCalledTimes(2);

    // The bus down: 30 s, measured on a clock that doesn't go back.
    latest().ends(1013);
    jest.setSystemTime(Date.now() - 3_600_000);
    appState.go('background');
    await tick(BACKGROUND_GRACE_MS);
    appState.go('active');
    await tick(SOCKET_MS.busDown);
    expect(FakeSocket.all).toHaveLength(2);
  });
});

describe('Phase 4 audit fixes: the socket (PUSH-12)', () => {
  /** Every topic the socket was asked to listen for, and not asked to stop. */
  const listening = (sock: FakeSocket) => {
    const on = new Set<string>();
    for (const m of sock.sent) {
      ((m.subscribe as string[]) ?? []).forEach((t) => on.add(t));
      ((m.unsubscribe as string[]) ?? []).forEach((t) => on.delete(t));
    }
    return [...on];
  };
  const ready = async (l: ReturnType<typeof createLive>, ...listen: string[][]) => {
    l.setSession(session(ticketFetch()).s);
    for (const t of listen) l.listen(t, jest.fn());
    await tick();
    latest().says({ ready: true });
  };

  it('keeps what the server refused, asks once more after 30 s for one a new site could explain, and counts it taken if the server stays quiet', async () => {
    const { l } = setup();
    const onState = jest.fn();
    l.onState(onState);
    await ready(l, [topics.admin.jobs, topics.site('w2').build, topics.org('o9').team]);
    onState.mockClear();
    latest().says({ refused: [topics.site('w2').build, topics.org('o9').team, topics.admin.jobs] });
    expect([topics.site('w2').build, topics.org('o9').team, topics.admin.jobs].every(l.refused)).toBe(true);
    // Screens hear of it, so they stop relaxing.
    expect(onState).toHaveBeenCalled();
    const sent = latest().sent.length;
    await tick(SOCKET_MS.refusedRetry);
    // Asked again: the site and the org (a site made, an org joined since the ticket), not admin.
    expect(latest().sent.slice(sent)).toEqual([{ subscribe: [topics.site('w2').build, topics.org('o9').team] }]);
    // Refused again: kept. The other, quiet for refusedSettle: taken.
    latest().says({ refused: [topics.org('o9').team] });
    await tick(SOCKET_MS.refusedSettle);
    expect(l.refused(topics.site('w2').build)).toBe(false);
    expect(l.refused(topics.org('o9').team)).toBe(true);
    expect(l.refused(topics.admin.jobs)).toBe(true);
    // Once each per socket: nothing more is asked.
    const after = latest().sent.length;
    for (let i = 0; i < 3; i++) {
      latest().says({ alive: true });
      await tick(SOCKET_MS.refusedRetry);
    }
    expect(latest().sent).toHaveLength(after);
    // A new socket starts with nothing refused.
    latest().ends(4000);
    await tick(SOCKET_MS.jitter);
    latest().says({ ready: true });
    expect(l.refused(topics.org('o9').team)).toBe(false);
    expect(l.refused(topics.admin.jobs)).toBe(false);
  });

  it('a topic past MAX_TOPICS, never asked for, counts as refused', async () => {
    const { l } = setup();
    await ready(l, Array.from({ length: MAX_TOPICS + 1 }, (_, i) => topics.admin.user(`x${i}`)));
    await tick(0);
    expect(l.refused(topics.admin.user('x0'))).toBe(false);
    expect(l.refused(topics.admin.user(`x${MAX_TOPICS}`))).toBe(true);
  });

  it('the first subscribe to a socket listening for nothing goes at once; later changes wait SYNC_MS', async () => {
    const { l } = setup();
    const off = l.listen([topics.admin.users], jest.fn());
    await ready(l);
    off();
    await tick(SYNC_MS);
    // Listening for nothing now (the socket stays a moment, between screens).
    expect(listening(latest())).toEqual([]);
    latest().sent = [];
    l.listen([topics.admin.jobs], jest.fn());
    l.listen([topics.admin.monitoring], jest.fn());
    await tick(0);
    // Both screens of the render in one message, without the wait.
    expect(latest().sent).toEqual([{ subscribe: [topics.admin.jobs, topics.admin.monitoring] }]);
    l.listen([topics.admin.settings], jest.fn());
    await tick(SYNC_MS - 1);
    expect(latest().sent).toHaveLength(1);
    await tick(1);
    expect(latest().sent).toHaveLength(2);
  });

  it('splits a subscribe over 12 KB into frames, every unsubscribe first', async () => {
    const { l } = setup();
    const long = (p: string) => Array.from({ length: 150 }, (_, i) => topics.addition(`${p}${'c'.repeat(90)}${i}`));
    const off = l.listen(long('a'), jest.fn());
    await ready(l);
    await tick(0);
    expect(latest().sent.length).toBeGreaterThan(1);
    expect(latest().sent.every((m) => JSON.stringify(m).length <= 12_000)).toBe(true);
    const before = latest().sent.length;
    off();
    l.listen(long('b'), jest.fn());
    await tick(SYNC_MS);
    const frames = latest().sent.slice(before);
    expect(frames.length).toBeGreaterThan(2);
    const firstSub = frames.findIndex((m) => 'subscribe' in m);
    expect(frames.slice(firstSub).some((m) => 'unsubscribe' in m)).toBe(false);
    expect(new Set(listening(latest()))).toEqual(new Set(long('b')));
  });

  it('after the bus went down (1013) it waits 30 s and up to 30 s more, at random', async () => {
    const appState = fakeAppState();
    const l = createLive({ webSocket: () => FakeSocket, appState, random: () => 1 });
    l.setSession(session(ticketFetch()).s);
    l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().ends(1013);
    await tick(SOCKET_MS.busDown + SOCKET_MS.busDownSpread - 1);
    expect(FakeSocket.all).toHaveLength(1);
    await tick(1);
    expect(FakeSocket.all).toHaveLength(2);
    l.dispose();
  });
});

describe('Phase 3 audit fixes: a screen’s loader', () => {
  beforeEach(() => {
    (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
    jest.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => jest.spyOn(Math, 'random').mockRestore());

  const goLive = () => live.setSession({ api: { post: async () => ({ ticket: 'T1' }) } as unknown as Api, baseUrl: 'https://campaign-sites.com', checkSession: async () => true });

  it('a change heard just before its poll comes round makes one refresh, not two', async () => {
    let n = 0;
    let land: () => void = () => undefined;
    let holdNext = false;
    mockGet.mockImplementation(() => {
      n += 1;
      const body = { n };
      if (!holdNext) return Promise.resolve(body);
      holdNext = false;
      return new Promise((resolve) => (land = () => resolve(body)));
    });
    goLive();
    await render(
      <ThemeProvider>
        <BuildsScreen />
      </ThemeProvider>,
    );
    await tick();
    expect(await screen.findByText('runs 1')).toBeTruthy();
    // Not yet live: its poll is due 15 s after that load. A notification just before it.
    await tick(CADENCE_MS.normal - 100);
    holdNext = true;
    await act(async () => live.deliverLocal(['admin:jobs']));
    expect(mockGet).toHaveBeenCalledTimes(2);
    // The poll's time passes while that refresh is on its way.
    await tick(200);
    await act(async () => land());
    await tick(MIN_GAP_MS * 2);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('the phone’s clock set back doesn’t hold a heard change for an hour', async () => {
    let n = 0;
    mockGet.mockImplementation(async () => ({ n: ++n }));
    goLive();
    await render(
      <ThemeProvider>
        <BuildsScreen />
      </ThemeProvider>,
    );
    await tick();
    await act(async () => latest().says({ ready: true }));
    await tick(MIN_GAP_MS);
    jest.setSystemTime(Date.now() - 3_600_000);
    await act(async () => latest().says({ changed: ['admin:jobs'] }));
    await tick(MIN_GAP_MS);
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('runs 2')).toBeTruthy();
  });
});
