/**
 * @jest-environment node
 *
 * PUSH-3: the live routes. A ticket only under a session, never cached; the socket only with a
 * ticket, spent before the upgrade, and closed 4401 without one.
 */
const mockIssue = jest.fn();
const mockSpend = jest.fn();
const mockEnabled = jest.fn();
jest.mock('@/lib/live-access', () => ({
  issueTicket: (...a: unknown[]) => mockIssue(...a),
  spendTicket: (...a: unknown[]) => mockSpend(...a),
  liveEnabled: () => mockEnabled(),
  additionOrganization: jest.fn(),
  memberAccess: jest.fn(),
}));
const mockRun = jest.fn();
jest.mock('@/lib/live-socket', () => ({ CLOSE: { ticket: 4401, busDown: 1013 }, runLiveSocket: (...a: unknown[]) => mockRun(...a) }));
const mockUpgrade = jest.fn();
const mockDeadline = jest.fn();
jest.mock('@vercel/functions', () => ({ upgradeWebSocket: (...a: unknown[]) => mockUpgrade(...a), getDeadline: () => mockDeadline() }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));

import { POST as TICKET } from '@/app/api/live/ticket/route';
import { GET as SOCKET } from '@/app/api/live/socket/route';

const GRANT = { userId: 'u1', sessionKey: 'k', admin: false, orgIds: ['o1'], siteIds: [] };
const upgrade = (ticket?: string, headers: Record<string, string> = {}) =>
  new Request(`https://x.test/api/live/socket${ticket === undefined ? '' : `?ticket=${ticket}`}`, { headers: { upgrade: 'websocket', host: 'x.test', ...headers } });

function fakeWs() {
  return { close: jest.fn(), send: jest.fn(), ping: jest.fn(), on: jest.fn() };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockEnabled.mockReturnValue(true);
  mockUpgrade.mockImplementation(async () => new Response(null, { status: 200 }));
});

describe('POST /api/live/ticket', () => {
  it('returns the ticket, never cached', async () => {
    mockIssue.mockResolvedValue({ ok: true, ticket: 't'.repeat(32), expiresIn: 60 });
    const res = await TICKET({} as never);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ticket: 't'.repeat(32), expiresIn: 60 });
  });

  it('passes a refusal on, and a failure is a plain 503', async () => {
    mockIssue.mockResolvedValue({ ok: false, status: 401, error: 'Unauthorized' });
    expect((await TICKET({} as never)).status).toBe(401);
    mockIssue.mockResolvedValue({ ok: false, status: 429, error: 'Too many' });
    expect((await TICKET({} as never)).status).toBe(429);
    mockIssue.mockRejectedValue(new Error('redis password=hunter2'));
    const res = await TICKET({} as never);
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('hunter2');
  });
});

describe('GET /api/live/socket', () => {
  it('refuses a request that isn’t an upgrade, and doesn’t spend a ticket on it', async () => {
    const res = await SOCKET(new Request('https://x.test/api/live/socket?ticket=abc'));
    expect(res.status).toBe(426);
    expect(mockSpend).not.toHaveBeenCalled();
  });

  it('is off without the bus', async () => {
    mockEnabled.mockReturnValue(false);
    expect((await SOCKET(upgrade('t'))).status).toBe(503);
    expect(mockSpend).not.toHaveBeenCalled();
    expect(mockUpgrade).not.toHaveBeenCalled();
  });

  it('spends the ticket before upgrading, and runs the socket with its grant until the platform’s deadline', async () => {
    mockSpend.mockResolvedValue(GRANT);
    mockDeadline.mockReturnValue(new Date(5_000_000));
    await SOCKET(upgrade('T'.repeat(32)));
    expect(mockSpend).toHaveBeenCalledWith('T'.repeat(32));
    expect(mockSpend.mock.invocationCallOrder[0]).toBeLessThan(mockUpgrade.mock.invocationCallOrder[0]);
    expect(mockUpgrade.mock.calls[0][1]).toEqual({ maxPayload: 16 * 1024 });
    const ws = fakeWs();
    await mockUpgrade.mock.calls[0][0](ws);
    expect(mockRun).toHaveBeenCalledWith(ws, GRANT, expect.objectContaining({ deadline: 5_000_000 }));
    expect(ws.close).not.toHaveBeenCalled();
  });

  it('closes with 4401 at once without a good ticket (none, spent, expired or forged)', async () => {
    mockSpend.mockResolvedValue(null);
    for (const t of [undefined, 'spent'.padEnd(32, 'x'), 'forged']) {
      mockUpgrade.mockClear();
      await SOCKET(upgrade(t));
      const ws = fakeWs();
      await mockUpgrade.mock.calls[0][0](ws);
      expect(ws.close).toHaveBeenCalledWith(4401, 'ticket');
    }
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('refuses a page on another site (Origin), before spending a ticket; the app sends none', async () => {
    const res = await SOCKET(upgrade('t'.repeat(32), { origin: 'https://evil.test' }));
    expect(res.status).toBe(403);
    expect(mockSpend).not.toHaveBeenCalled();
    mockSpend.mockResolvedValue(GRANT);
    expect((await SOCKET(upgrade('t'.repeat(32), { origin: 'https://x.test' }))).status).toBe(200);
    expect((await SOCKET(upgrade('t'.repeat(32)))).status).toBe(200);
  });

  it('a ticket store that can\'t be read means "try later" (1013), not "signed out", and errors are heard', async () => {
    mockSpend.mockResolvedValue('unavailable');
    await SOCKET(upgrade('t'.repeat(32)));
    const ws = fakeWs();
    mockUpgrade.mock.calls[0][0](ws);
    expect(ws.on).toHaveBeenCalledWith('error', expect.any(Function));
    expect(ws.close).toHaveBeenCalledWith(1013, 'try later');
    expect(mockRun).not.toHaveBeenCalled();
  });
});

