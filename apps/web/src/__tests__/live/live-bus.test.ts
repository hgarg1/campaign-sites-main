/**
 * @jest-environment node
 *
 * PUSH-2: the change bus. Only topics travel; a publish never fails a write; bursts coalesce;
 * one subscriber per instance; it runs on LIVE_REDIS_URL alone.
 */
const mockCreateClient = jest.fn();
jest.mock('redis', () => ({ createClient: (...a: unknown[]) => mockCreateClient(...a) }));
const mockWarn = jest.fn();
jest.mock('@/lib/logger', () => ({ logger: { warn: (...a: unknown[]) => mockWarn(...a), error: jest.fn(), info: jest.fn() } }));

import {
  COALESCE_MS,
  LIVE_CHANNEL,
  MAX_TOPICS_PER_MESSAGE,
  PUBLISH_TIMEOUT_MS,
  SUBSCRIBER_PING_MS,
  SUBSCRIBER_PING_TIMEOUT_MS,
  accessChanged,
  memoryTransport,
  publishChange,
  sessionEnded,
  setLiveTransportForTests,
  subscribeChanges,
  type LiveTransport,
} from '@/lib/live-bus';
import { topics } from '@/lib/live-topics';

const sent = (t: { sent: string[] }) => t.sent.map((m) => JSON.parse(m));

beforeEach(() => {
  jest.useFakeTimers();
  mockWarn.mockClear();
  mockCreateClient.mockReset();
  delete process.env.LIVE_REDIS_URL;
  setLiveTransportForTests(undefined);
});
afterEach(() => jest.useRealTimers());

describe('publishing', () => {
  it('without LIVE_REDIS_URL publishes nothing and resolves at once', async () => {
    process.env.REDIS_URL = 'redis://old-cache';
    await expect(publishChange(topics.org('o1').team)).resolves.toBeUndefined();
    expect(mockCreateClient).not.toHaveBeenCalled();
    delete process.env.REDIS_URL;
  });

  it('sends a burst within 250 ms as one message of distinct topics, and every caller resolves after it', async () => {
    const bus = memoryTransport();
    setLiveTransportForTests(bus);
    const a = publishChange(topics.site('w1').build, topics.admin.jobs);
    jest.advanceTimersByTime(100);
    const b = publishChange(topics.site('w1').build, topics.org('o1').websites);
    expect(bus.sent).toHaveLength(0);
    jest.advanceTimersByTime(COALESCE_MS);
    await Promise.all([a, b]);
    expect(sent(bus)).toEqual([{ topics: ['site:w1:build', 'admin:jobs', 'org:o1:websites'], at: expect.any(Number) }]);
    const c = publishChange(topics.addition('a1'));
    jest.advanceTimersByTime(COALESCE_MS);
    await c;
    expect(sent(bus)[1].topics).toEqual(['addition:a1']);
  });

  it('drops malformed topics, and sends nothing when none is left', async () => {
    const bus = memoryTransport();
    setLiveTransportForTests(bus);
    const p = publishChange('org:o1', 'Org:bad', 'org:o1:team\n', '');
    jest.advanceTimersByTime(COALESCE_MS);
    await p;
    expect(sent(bus)[0].topics).toEqual(['org:o1']);
    expect(mockWarn).toHaveBeenCalledWith('Live bus dropped malformed topics', 'live-bus', { dropped: 3 });
    await publishChange('nope nope');
    jest.advanceTimersByTime(COALESCE_MS);
    expect(bus.sent).toHaveLength(1);
  });

  it('splits more than 100 topics over several messages', async () => {
    const bus = memoryTransport();
    setLiveTransportForTests(bus);
    const p = publishChange(...Array.from({ length: MAX_TOPICS_PER_MESSAGE + 5 }, (_, i) => topics.org(`o${i}`).all));
    jest.advanceTimersByTime(COALESCE_MS);
    await p;
    expect(sent(bus).map((m) => m.topics.length)).toEqual([MAX_TOPICS_PER_MESSAGE, 5]);
  });

  it('never fails the write: a bus that throws is logged and skipped, and the next publish still goes', async () => {
    const good = memoryTransport();
    let fail = true;
    const flaky: LiveTransport = {
      publish: (m) => (fail ? Promise.reject(new Error('ECONNREFUSED')) : good.publish(m)),
      subscribe: good.subscribe,
    };
    setLiveTransportForTests(flaky);
    const p = publishChange(topics.org('o1').team);
    jest.advanceTimersByTime(COALESCE_MS);
    await expect(p).resolves.toBeUndefined();
    expect(mockWarn).toHaveBeenCalledWith('Live bus publish skipped', 'live-bus', { topics: 1, error: 'ECONNREFUSED' });
    fail = false;
    const q = publishChange(topics.org('o1').team);
    jest.advanceTimersByTime(COALESCE_MS);
    await q;
    expect(good.sent).toHaveLength(1);
  });

  it('never holds the write up: a bus that hangs is given up after 2 s', async () => {
    setLiveTransportForTests({ publish: () => new Promise(() => {}), subscribe: async () => {} });
    let done = false;
    const p = publishChange(topics.org('o1').team).then(() => (done = true));
    jest.advanceTimersByTime(COALESCE_MS);
    await Promise.resolve();
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(PUBLISH_TIMEOUT_MS);
    await p;
    expect(done).toBe(true);
    expect(mockWarn).toHaveBeenCalledWith('Live bus publish skipped', 'live-bus', { topics: 1, error: 'timed out' });
  });

  it('a session that ends and access that changes are control topics', async () => {
    const bus = memoryTransport();
    setLiveTransportForTests(bus);
    const p = Promise.all([sessionEnded('s1'), accessChanged('u1')]);
    jest.advanceTimersByTime(COALESCE_MS);
    await p;
    expect(sent(bus)[0].topics).toEqual(['control:session-ended:s1', 'control:access-changed:u1']);
  });
});

describe('hearing', () => {
  it('hands each message to every handler, keeps the valid topics, and survives a handler that throws', async () => {
    const bus = memoryTransport();
    setLiveTransportForTests(bus);
    const one = jest.fn(() => {
      throw new Error('boom');
    });
    const two = jest.fn();
    const s1 = subscribeChanges(one);
    const s2 = subscribeChanges(two);
    await expect(s1.ready).resolves.toBe(true);
    await expect(s2.ready).resolves.toBe(true);
    await bus.publish(JSON.stringify({ topics: ['org:o1:team', 'BAD', 42], at: 5 }));
    await Promise.resolve();
    expect(two).toHaveBeenCalledWith(['org:o1:team'], 5);
    expect(one).toHaveBeenCalled();
    expect(mockWarn).toHaveBeenCalledWith('Live bus handler failed', 'live-bus', { error: 'boom' });
    s2.stop();
    await bus.publish(JSON.stringify({ topics: ['org:o1'], at: 6 }));
    await Promise.resolve();
    expect(two).toHaveBeenCalledTimes(1);
  });

  it('ignores what isn’t a message of topics', async () => {
    const bus = memoryTransport();
    setLiveTransportForTests(bus);
    const h = jest.fn();
    await subscribeChanges(h).ready;
    for (const m of ['not json', 'null', '"str"', JSON.stringify({ topics: 'org:o1', at: 1 }), JSON.stringify({ topics: ['org:o1'] }), JSON.stringify({ topics: ['bad topic'], at: 1 })]) await bus.publish(m);
    await Promise.resolve();
    expect(h).not.toHaveBeenCalled();
  });

  it('without a bus it isn’t listening, and says so', async () => {
    await expect(subscribeChanges(jest.fn()).ready).resolves.toBe(false);
  });
});

describe('on Redis', () => {
  function fakeClient() {
    return {
      on: jest.fn(),
      connect: jest.fn().mockResolvedValue(undefined),
      publish: jest.fn().mockResolvedValue(1),
      subscribe: jest.fn().mockResolvedValue(undefined),
      ping: jest.fn().mockResolvedValue('PONG'),
      disconnect: jest.fn().mockResolvedValue(undefined),
    };
  }

  it('connects to LIVE_REDIS_URL, keeps one publisher, and one subscriber however many listen', async () => {
    process.env.LIVE_REDIS_URL = 'rediss://live.example:6379';
    const clients = [fakeClient(), fakeClient()];
    mockCreateClient.mockImplementationOnce(() => clients[0]).mockImplementationOnce(() => clients[1]);
    const p = publishChange(topics.org('o1').team);
    jest.advanceTimersByTime(COALESCE_MS);
    await p;
    const q = publishChange(topics.org('o1').roles);
    jest.advanceTimersByTime(COALESCE_MS);
    await q;
    expect(clients[0].publish).toHaveBeenCalledTimes(2);
    expect(clients[0].publish).toHaveBeenCalledWith(LIVE_CHANNEL, expect.stringContaining('"org:o1:team"'));
    const a = subscribeChanges(jest.fn());
    const b = subscribeChanges(jest.fn());
    await Promise.all([a.ready, b.ready]);
    expect(clients[1].subscribe).toHaveBeenCalledTimes(1);
    expect(clients[1].subscribe).toHaveBeenCalledWith(LIVE_CHANNEL, expect.any(Function));
    expect(mockCreateClient).toHaveBeenCalledTimes(2);
    for (const call of mockCreateClient.mock.calls) expect(call[0]).toMatchObject({ url: 'rediss://live.example:6379', disableOfflineQueue: true });
    // Every connection reports its errors rather than throwing them.
    for (const c of clients) expect(c.on).toHaveBeenCalledWith('error', expect.any(Function));
  });

  it('a subscriber that can’t connect isn’t listening, and the next listener tries again', async () => {
    process.env.LIVE_REDIS_URL = 'rediss://live.example:6379';
    const down = { ...fakeClient(), connect: jest.fn().mockRejectedValue(new Error('ETIMEDOUT')) };
    const up = fakeClient();
    mockCreateClient.mockImplementationOnce(() => down).mockImplementationOnce(() => up);
    await expect(subscribeChanges(jest.fn()).ready).resolves.toBe(false);
    await expect(subscribeChanges(jest.fn()).ready).resolves.toBe(true);
    expect(up.subscribe).toHaveBeenCalledTimes(1);
  });

  it('pings its subscriber; one unanswered is a subscriber lost, and its sockets are told (PUSH-12)', async () => {
    process.env.LIVE_REDIS_URL = 'rediss://live.example:6379';
    const sub = fakeClient();
    mockCreateClient.mockImplementationOnce(() => sub);
    const lost = jest.fn();
    const s = subscribeChanges(jest.fn(), lost);
    await expect(s.ready).resolves.toBe(true);
    // Answered: nothing happens, and it pings again.
    await jest.advanceTimersByTimeAsync(SUBSCRIBER_PING_MS);
    expect(sub.ping).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(SUBSCRIBER_PING_MS);
    expect(sub.ping).toHaveBeenCalledTimes(2);
    expect(lost).not.toHaveBeenCalled();
    // Half-open: the PING never comes back.
    sub.ping.mockImplementation(() => new Promise(() => undefined));
    await jest.advanceTimersByTimeAsync(SUBSCRIBER_PING_MS + SUBSCRIBER_PING_TIMEOUT_MS);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(sub.disconnect).toHaveBeenCalled();
    // And no more pings on a subscriber given up.
    const pings = sub.ping.mock.calls.length;
    await jest.advanceTimersByTimeAsync(SUBSCRIBER_PING_MS * 3);
    expect(sub.ping).toHaveBeenCalledTimes(pings);
    s.stop();
  });
});

describe('a subscriber lost', () => {
  it('tells those listening, and the next listener opens a fresh one', async () => {
    const bus = memoryTransport();
    setLiveTransportForTests(bus);
    const lost = jest.fn();
    const s1 = subscribeChanges(() => undefined, lost);
    await expect(s1.ready).resolves.toBe(true);
    bus.drop();
    expect(lost).toHaveBeenCalledTimes(1);
    const heard = jest.fn();
    const s2 = subscribeChanges(heard);
    await expect(s2.ready).resolves.toBe(true);
    const p = publishChange(topics.addition('a1'));
    jest.advanceTimersByTime(COALESCE_MS);
    await p;
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(heard).toHaveBeenCalledWith(['addition:a1'], expect.any(Number));
    s1.stop();
    s2.stop();
  });
});
