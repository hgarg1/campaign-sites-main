/**
 * @jest-environment node
 *
 * PUSH-3 security: one open live socket. Only what it may hear and asked for reaches it; a
 * person's own topics reach only them; their session ending or access changing closes it.
 */
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/database', () => ({ prisma: {} }));
jest.mock('@/lib/request-session', () => ({}));
jest.mock('@/lib/session-auth', () => ({}));
jest.mock('@/lib/mobile-admin', () => ({}));
jest.mock('@/lib/rbac', () => ({}));
jest.mock('@/lib/cross-org-auth', () => ({}));
jest.mock('redis', () => ({ createClient: jest.fn() }));

import { MAX_TOPICS_PER_SOCKET, type LiveGrant } from '@/lib/live-access';
import { memoryTransport, setLiveTransportForTests, type LiveTransport } from '@/lib/live-bus';
import { ACCESS_REFRESH_MS, CLOSE, PING_MS, RENEW_BEFORE_MS, SOCKET_LIMITS, runLiveSocket, type LiveSocket } from '@/lib/live-socket';
import { topics } from '@/lib/live-topics';

class FakeSocket implements LiveSocket {
  sent: unknown[] = [];
  closed: { code: number; reason: string } | null = null;
  pings = 0;
  private handlers: Record<string, ((d?: unknown) => void)[]> = {};
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code: number, reason: string) {
    this.closed = { code, reason };
    for (const h of this.handlers.close ?? []) h();
  }
  ping() {
    this.pings++;
  }
  on(event: string, fn: (d?: unknown) => void) {
    (this.handlers[event] ??= []).push(fn);
  }
  say(message: unknown) {
    for (const h of this.handlers.message ?? []) h(Buffer.from(typeof message === 'string' ? message : JSON.stringify(message)));
  }
  emit(event: string, d?: unknown) {
    for (const h of this.handlers[event] ?? []) h(d);
  }
  listens(event: string) {
    return (this.handlers[event] ?? []).length > 0;
  }
  changed() {
    return this.sent.filter((m): m is { changed: string[] } => typeof m === 'object' && m !== null && 'changed' in m).map((m) => m.changed);
  }
  refused() {
    return this.sent.filter((m): m is { refused: string[] } => typeof m === 'object' && m !== null && 'refused' in m).map((m) => m.refused);
  }
}

const MEMBER: LiveGrant = { userId: 'u1', sessionKey: 'sess1', admin: false, orgIds: ['o1'], siteIds: ['w1'] };
const NOW = 1_000_000;
const DEADLINE = NOW + 300_000;
let bus: ReturnType<typeof memoryTransport>;

// Enough promise ticks for a socket's queued subscribes (up to 200 lookups) to finish.
const flush = async () => {
  for (let i = 0; i < 2_000; i++) await Promise.resolve();
};
const publish = async (...list: string[]) => {
  await bus.publish(JSON.stringify({ topics: list, at: Date.now() }));
  await flush();
};

async function open(grant: LiveGrant = MEMBER, additionOrg = async (_id: string): Promise<string | null> => null) {
  const ws = new FakeSocket();
  runLiveSocket(ws, grant, { deadline: DEADLINE, now: () => NOW, random: () => 0, additionOrg });
  await flush();
  return ws;
}

beforeEach(() => {
  jest.useFakeTimers();
  bus = memoryTransport();
  setLiveTransportForTests(bus);
});
afterEach(() => jest.useRealTimers());

it('says it is ready, then delivers only the topics it listens for and may hear', async () => {
  const ws = await open();
  expect(ws.sent[0]).toEqual({ ready: true });
  ws.say({ subscribe: [topics.org('o1').team, topics.org('o2').team, topics.admin.jobs, topics.site('w1').build] });
  await flush();
  await publish(topics.org('o1').team, topics.org('o2').team, topics.admin.jobs, topics.org('o1').billing);
  await publish(topics.site('w1').build);
  await publish(topics.org('o1').all);
  expect(ws.changed()).toEqual([['org:o1:team'], ['site:w1:build'], ['org:o1']]);
});

it('a person’s own topics reach them under their own names, and never anyone else', async () => {
  const mine = await open();
  const theirs = await open({ ...MEMBER, userId: 'u2', sessionKey: 'sess2' });
  for (const ws of [mine, theirs]) ws.say({ subscribe: [topics.me.notifications] });
  await flush();
  await publish(topics.user('u1').notifications);
  expect(mine.changed()).toEqual([['notifications']]);
  expect(theirs.changed()).toEqual([]);
  // Nor can anyone listen for another's by name.
  theirs.say({ subscribe: [topics.user('u1').notifications] });
  await flush();
  await publish(topics.user('u1').notifications);
  expect(theirs.changed()).toEqual([]);
});

it('its own session ending closes it with 4401; another session ending doesn’t', async () => {
  const ws = await open();
  await publish(topics.control.sessionEnded('sess2'));
  expect(ws.closed).toBeNull();
  await publish(topics.control.sessionEnded('sess1'));
  expect(ws.closed).toEqual({ code: CLOSE.sessionEnded, reason: 'session ended' });
});

it('its person’s access changing closes it with 4403; another person’s doesn’t', async () => {
  const ws = await open();
  await publish(topics.control.accessChanged('u2'));
  expect(ws.closed).toBeNull();
  await publish(topics.control.accessChanged('u1'));
  expect(ws.closed).toEqual({ code: CLOSE.accessChanged, reason: 'access changed' });
  // Closed: nothing more is sent, and it no longer listens on the bus.
  const before = ws.sent.length;
  await publish(topics.org('o1').all);
  expect(ws.sent).toHaveLength(before);
});

it('listens for at most 200 topics; the 201st is dropped', async () => {
  const ws = await open({ ...MEMBER, admin: true });
  const asked = Array.from({ length: MAX_TOPICS_PER_SOCKET + 1 }, (_, i) => topics.org(`o${i}`).all);
  ws.say({ subscribe: asked });
  await flush();
  await publish(asked[MAX_TOPICS_PER_SOCKET]);
  await publish(asked[MAX_TOPICS_PER_SOCKET - 1]);
  expect(ws.changed()).toEqual([[asked[MAX_TOPICS_PER_SOCKET - 1]]]);
});

it('says which topics it didn’t take: not allowed, or past 200 (PUSH-12)', async () => {
  const ws = await open();
  ws.say({ subscribe: [topics.org('o1').team, topics.org('o2').team, topics.admin.jobs] });
  await flush();
  expect(ws.refused()).toEqual([['org:o2:team', 'admin:jobs']]);
  // Everything taken: nothing to say.
  ws.say({ subscribe: [topics.site('w1').build] });
  await flush();
  expect(ws.refused()).toHaveLength(1);

  const full = await open({ ...MEMBER, admin: true });
  const asked = Array.from({ length: MAX_TOPICS_PER_SOCKET + 2 }, (_, i) => topics.org(`o${i}`).all);
  full.say({ subscribe: asked.slice(0, MAX_TOPICS_PER_SOCKET - 1) });
  await flush();
  full.say({ subscribe: asked.slice(MAX_TOPICS_PER_SOCKET - 1) });
  await flush();
  expect(full.refused()).toEqual([asked.slice(MAX_TOPICS_PER_SOCKET)]);
});

it('unsubscribes, and ignores anything that isn’t a subscribe or unsubscribe of topics', async () => {
  const ws = await open();
  ws.say({ subscribe: [topics.org('o1').team] });
  ws.say('not json');
  ws.say({ subscribe: 'org:o1' });
  ws.say({ subscribe: [42, null, { t: 1 }] });
  ws.say({ hello: 'there' });
  ws.say({ unsubscribe: [topics.org('o1').team] });
  await flush();
  await publish(topics.org('o1').team);
  expect(ws.changed()).toEqual([]);
  expect(ws.closed).toBeNull();
});

it('asks about an addition before listening for it', async () => {
  const lookup = jest.fn(async (id: string) => (id === 'a1' ? 'o1' : 'o2'));
  const ws = await open(MEMBER, lookup);
  ws.say({ subscribe: [topics.addition('a1'), topics.addition('a2')] });
  await flush();
  await publish(topics.addition('a1'), topics.addition('a2'));
  expect(ws.changed()).toEqual([['addition:a1']]);
});

it('pings every 25 s, and closes cleanly with 4000 before the platform’s deadline', async () => {
  const ws = await open();
  jest.advanceTimersByTime(PING_MS * 2);
  expect(ws.pings).toBe(2);
  jest.advanceTimersByTime(DEADLINE - NOW - RENEW_BEFORE_MS - PING_MS * 2 - 1);
  expect(ws.closed).toBeNull();
  jest.advanceTimersByTime(1);
  expect(ws.closed).toEqual({ code: CLOSE.renew, reason: 'renew' });
  const pings = ws.pings;
  jest.advanceTimersByTime(PING_MS * 3);
  expect(ws.pings).toBe(pings);
});

it('closes with 1013 when the bus can’t be reached, and sends nothing else', async () => {
  const down: LiveTransport = { publish: async () => {}, subscribe: () => Promise.reject(new Error('ECONNREFUSED')) };
  setLiveTransportForTests(down);
  const ws = await open();
  expect(ws.closed).toEqual({ code: CLOSE.busDown, reason: 'live updates unavailable' });
  expect(ws.sent).toEqual([]);
});

describe('access that grew after the ticket', () => {
  async function openWith(refreshAccess: () => Promise<{ orgIds: string[]; siteIds: string[] }>, clock: { now: number }) {
    const ws = new FakeSocket();
    runLiveSocket(ws, MEMBER, { deadline: DEADLINE, now: () => clock.now, random: () => 0, additionOrg: async () => null, refreshAccess });
    await flush();
    return ws;
  }

  it('a site made since the ticket is heard once access is read again', async () => {
    const clock = { now: NOW };
    const refresh = jest.fn(async () => ({ orgIds: ['o1'], siteIds: ['w1', 'w2'] }));
    const ws = await openWith(refresh, clock);
    ws.say({ subscribe: [topics.site('w2').additions] });
    await flush();
    await publish(topics.site('w2').additions);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(ws.changed()).toEqual([['site:w2:additions']]);
  });

  it('still refused when access says no, and read again at most every 30 s', async () => {
    const clock = { now: NOW };
    const refresh = jest.fn(async () => ({ orgIds: ['o1'], siteIds: ['w1'] }));
    const ws = await openWith(refresh, clock);
    ws.say({ subscribe: [topics.site('w9').additions, topics.org('o9').team] });
    ws.say({ subscribe: [topics.site('w8').build] });
    await flush();
    expect(refresh).toHaveBeenCalledTimes(1);
    clock.now += ACCESS_REFRESH_MS;
    ws.say({ subscribe: [topics.site('w9').additions] });
    await flush();
    expect(refresh).toHaveBeenCalledTimes(2);
    await publish(topics.site('w9').additions, topics.org('o9').team, topics.site('w8').build);
    expect(ws.changed()).toEqual([]);
    // Each said, including the one not looked up again within the 30 s.
    expect(ws.refused()).toEqual([['site:w9:additions', 'org:o9:team'], ['site:w8:build'], ['site:w9:additions']]);
  });

  it('never for admin topics, a person\'s own, or a failed read', async () => {
    const clock = { now: NOW };
    const refresh = jest.fn(async () => {
      throw new Error('db down');
    });
    const ws = await openWith(refresh, clock);
    ws.say({ subscribe: [topics.admin.jobs, topics.control.accessChanged('u2')] });
    await flush();
    expect(refresh).not.toHaveBeenCalled();
    ws.say({ subscribe: [topics.site('w2').build] });
    await flush();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(ws.closed).toBeNull();
  });
});

describe('what a client may ask of its socket', () => {
  it('asks once per addition, however often it is named, and dedupes what it is sent', async () => {
    const lookup = jest.fn(async () => 'o9');
    const ws = await open(MEMBER, lookup);
    ws.say({ subscribe: [topics.addition('a1'), topics.addition('a1'), topics.addition('a1')] });
    ws.say({ subscribe: [topics.addition('a1')] });
    await flush();
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('closes (1008) a socket that keeps asking for what it may not hear', async () => {
    const ws = await open(MEMBER, async () => null);
    for (let i = 0; i < 3; i++) {
      ws.say({ subscribe: Array.from({ length: 200 }, (_, j) => topics.addition(`x${i}-${j}`)) });
      await flush();
    }
    expect(ws.closed?.code).toBe(CLOSE.policy);
  });

  it('closes (1008) a socket sending messages faster than an honest client would', async () => {
    const ws = await open();
    for (let i = 0; i <= SOCKET_LIMITS.messagesPerMinute; i++) ws.say({ unsubscribe: [] });
    expect(ws.closed?.code).toBe(CLOSE.policy);
  });

  it('closes (1008) a socket piling up subscribes faster than they are looked up', async () => {
    let release: () => void = () => undefined;
    const ws = await open(MEMBER, () => new Promise((r) => (release = () => r('o1'))));
    for (let i = 0; i <= SOCKET_LIMITS.queued; i++) ws.say({ subscribe: [topics.addition(`q${i}`)] });
    expect(ws.closed?.code).toBe(CLOSE.policy);
    release();
  });

  it('says it is alive with every ping, and hears its own errors', async () => {
    const ws = await open();
    jest.advanceTimersByTime(PING_MS);
    expect(ws.sent).toContainEqual({ alive: true });
    expect(() => ws.emit('error', new Error('Max payload size exceeded'))).not.toThrow();
    expect(ws.listens('error')).toBe(true);
  });

  it('closes with 1013 when its instance loses the bus, so its tab catches up elsewhere', async () => {
    const ws = await open();
    bus.drop();
    await flush();
    expect(ws.closed?.code).toBe(CLOSE.busDown);
  });
});
