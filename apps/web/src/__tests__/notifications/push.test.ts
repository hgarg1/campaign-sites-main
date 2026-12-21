/**
 * @jest-environment node
 *
 * MOB-6: push to the mobile app. Only signed-in phones with a token get
 * pushes; dead tokens are cleared from tickets and from receipts, never a token
 * the app registered again since; only the app registers a token, on its own
 * device; and the push preference is validated like the others.
 */
import { NextRequest } from 'next/server';

const db: any = {
  mobileDevice: { findMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
  pushTicket: { createMany: jest.fn(), findMany: jest.fn(), deleteMany: jest.fn() },
  userNotificationSettings: { upsert: jest.fn() },
  $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
};
let external = true;
let session: any = null;

jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isExternalServicesEnabled: () => external }));
jest.mock('@/lib/security-config', () => ({ sessionMaxAgeSeconds: async () => 7 * 24 * 3600 }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/request-session', () => ({
  getRequestSession: async (_req: unknown, opts?: { allowMobile?: boolean }) =>
    session && (session.channel === 'web' || opts?.allowMobile) ? session : null,
}));

import { checkPushReceipts, isPushToken, liveDevice, MAX_DEVICES_PER_USER, pushToUsers, setExpoClientForTests } from '@/lib/push';
import { PUT as registerToken } from '@/app/api/mobile/push-token/route';
import { PATCH as saveSettings } from '@/app/api/notifications/settings/route';

const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
const TOKEN_B = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]';

const fake = {
  chunkPushNotifications: (m: unknown[]) => [m],
  chunkPushNotificationReceiptIds: (ids: string[]) => [ids],
  sendPushNotificationsAsync: jest.fn(),
  getPushNotificationReceiptsAsync: jest.fn(),
};

const NOW = new Date('2026-12-08T12:00:00Z');
const WEEK = 7 * 24 * 3600;
const HOUR = 3600_000;

/** A device row as pushToUsers reads it: signed in an hour ago, owner in good standing. */
function device(id: string, pushToken: string | null, over: Record<string, any> = {}, user: Record<string, any> = {}) {
  return {
    id,
    userId: 'u1',
    pushToken,
    createdAt: new Date(NOW.getTime() - HOUR),
    revokedAt: null,
    signInMethod: 'password',
    ...over,
    user: {
      deletedAt: null,
      suspendedAt: null,
      passwordChangedAt: null,
      requirePasskey: false,
      _count: { passkeyCredentials: 0 },
      ...user,
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  external = true;
  session = { userId: 'u1', method: 'password', channel: 'mobile', deviceId: 'dev1' };
  setExpoClientForTests(fake as never);
  db.mobileDevice.updateMany.mockResolvedValue({ count: 1 });
  db.pushTicket.deleteMany.mockResolvedValue({ count: 0 });
  db.pushTicket.createMany.mockResolvedValue({ count: 0 });
});

describe('isPushToken', () => {
  it('accepts Expo tokens only', () => {
    expect(isPushToken(TOKEN_A)).toBe(true);
    expect(isPushToken('ExpoPushToken[x]')).toBe(true);
    for (const bad of ['', 'hello', 'ExponentPushToken[', 42, null, `ExponentPushToken[${'a'.repeat(300)}]`]) {
      expect(isPushToken(bad)).toBe(false);
    }
  });
});

describe('pushToUsers', () => {
  it('pushes to each signed-in phone with a token, and keeps the tickets', async () => {
    db.mobileDevice.findMany.mockResolvedValue([device('dev1', TOKEN_A), device('dev2', TOKEN_B)]);
    fake.sendPushNotificationsAsync.mockResolvedValue([
      { status: 'ok', id: 't1' },
      { status: 'ok', id: 't2' },
    ]);
    const result = await pushToUsers(['u1'], { title: 'Site is live', body: 'It is.', data: { websiteId: 'w1' } }, NOW);
    expect(result).toEqual({ sent: 2, failed: 0, cleared: 0 });

    const where = db.mobileDevice.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      userId: { in: ['u1'] },
      revokedAt: null,
      pushToken: { not: null },
      user: { deletedAt: null, suspendedAt: null },
    });
    expect(where.createdAt.gt).toEqual(new Date(NOW.getTime() - 7 * 24 * 3600 * 1000));

    const sent = fake.sendPushNotificationsAsync.mock.calls[0][0];
    expect(sent.map((m: { to: string }) => m.to)).toEqual([TOKEN_A, TOKEN_B]);
    expect(sent[0]).toMatchObject({ title: 'Site is live', body: 'It is.', data: { websiteId: 'w1' } });
    expect(db.pushTicket.createMany).toHaveBeenCalledWith({
      data: [
        { id: 't1', deviceId: 'dev1', pushToken: TOKEN_A },
        { id: 't2', deviceId: 'dev2', pushToken: TOKEN_B },
      ],
      skipDuplicates: true,
    });
  });

  it('clears a token Expo says is dead, only while it is still the device’s token', async () => {
    db.mobileDevice.findMany.mockResolvedValue([device('dev1', TOKEN_A), device('dev2', TOKEN_B)]);
    fake.sendPushNotificationsAsync.mockResolvedValue([
      { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
      { status: 'error', message: 'slow down', details: { error: 'MessageRateExceeded' } },
    ]);
    const result = await pushToUsers(['u1'], { title: 't', body: 'b' }, NOW);
    expect(result).toEqual({ sent: 0, failed: 2, cleared: 1 });
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ id: 'dev1', pushToken: TOKEN_A }] },
      data: { pushToken: null },
    });
    expect(db.pushTicket.createMany).not.toHaveBeenCalled();
  });

  it('counts a refused batch as failed, without throwing', async () => {
    db.mobileDevice.findMany.mockResolvedValue([device('dev1', TOKEN_A)]);
    fake.sendPushNotificationsAsync.mockRejectedValue(new Error('503'));
    await expect(pushToUsers(['u1'], { title: 't', body: 'b' }, NOW)).resolves.toEqual({ sent: 0, failed: 1, cleared: 0 });
  });

  it('keeps pushes small enough for Expo', async () => {
    db.mobileDevice.findMany.mockResolvedValue([device('dev1', TOKEN_A)]);
    fake.sendPushNotificationsAsync.mockResolvedValue([{ status: 'ok', id: 't1' }]);
    await pushToUsers(['u1'], { title: 'x'.repeat(500), body: 'y'.repeat(5000), data: { websiteId: 'w1', blob: 'z'.repeat(5000) } }, NOW);
    const [message] = fake.sendPushNotificationsAsync.mock.calls[0][0];
    expect(message.title.length).toBeLessThanOrEqual(120);
    expect(message.body.length).toBeLessThanOrEqual(400);
    expect(message.data).toEqual({ websiteId: 'w1' });
  });

  it('skips phones whose session has ended, and pushes to at most the newest few per person', async () => {
    const many = Array.from({ length: MAX_DEVICES_PER_USER + 2 }, (_, i) => device(`many${i}`, `ExponentPushToken[many${i}]`));
    db.mobileDevice.findMany.mockResolvedValue([
      ...many,
      device('changed', 'ExponentPushToken[changed]', { userId: 'u2' }, { passwordChangedAt: new Date(NOW.getTime() - 60_000) }),
      device('ok2', 'ExponentPushToken[ok2]', { userId: 'u2' }),
    ]);
    fake.sendPushNotificationsAsync.mockImplementation(async (chunk: unknown[]) => chunk.map((_, i) => ({ status: 'ok', id: `t${i}` })));
    const result = await pushToUsers(['u1', 'u2'], { title: 't', body: 'b' }, NOW);
    const to = fake.sendPushNotificationsAsync.mock.calls[0][0].map((m: { to: string }) => m.to);
    expect(to).toHaveLength(MAX_DEVICES_PER_USER + 1);
    expect(to).toContain('ExponentPushToken[ok2]');
    expect(to).not.toContain('ExponentPushToken[changed]');
    expect(to).not.toContain(`ExponentPushToken[many${MAX_DEVICES_PER_USER}]`);
    expect(result.sent).toBe(MAX_DEVICES_PER_USER + 1);
    expect(db.mobileDevice.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: 'desc' });
  });

  it('sends nothing while external services are off, or to no one', async () => {
    external = false;
    expect(await pushToUsers(['u1'], { title: 't', body: 'b' }, NOW)).toEqual({ sent: 0, failed: 0, cleared: 0 });
    external = true;
    expect(await pushToUsers([], { title: 't', body: 'b' }, NOW)).toEqual({ sent: 0, failed: 0, cleared: 0 });
    expect(db.mobileDevice.findMany).not.toHaveBeenCalled();
  });
});

describe('liveDevice: a phone’s session, by the rules every request is checked with', () => {
  const live = (over: Record<string, any> = {}, user: Record<string, any> = {}) => liveDevice(device('d', TOKEN_A, over, user) as never, WEEK, NOW);

  it('is live while nothing has ended it', () => expect(live()).toBe(true));
  it('ends when signed out, expired, suspended or deleted', () => {
    expect(live({ revokedAt: NOW })).toBe(false);
    expect(live({ createdAt: new Date(NOW.getTime() - WEEK * 1000 - 1) })).toBe(false);
    expect(live({}, { suspendedAt: NOW })).toBe(false);
    expect(live({}, { deletedAt: NOW })).toBe(false);
  });
  it('ends when the password changed after it signed in (a stolen phone after a reset)', () => {
    expect(live({}, { passwordChangedAt: new Date(NOW.getTime() - 60_000) })).toBe(false);
    expect(live({}, { passwordChangedAt: new Date(NOW.getTime() - 2 * HOUR) })).toBe(true);
  });
  it('ends a password session once the account requires a passkey it has, but not a passkey session', () => {
    const required = { requirePasskey: true, _count: { passkeyCredentials: 1 } };
    expect(live({ signInMethod: 'password' }, required)).toBe(false);
    expect(live({ signInMethod: null }, required)).toBe(false);
    expect(live({ signInMethod: 'passkey' }, required)).toBe(true);
    // Required but none set up yet: the session stands, as on the web.
    expect(live({ signInMethod: 'password' }, { requirePasskey: true })).toBe(true);
  });
});

describe('checkPushReceipts', () => {
  it('reads receipts of pushes 15+ minutes old, clears dead tokens, and forgets what it read', async () => {
    db.pushTicket.deleteMany.mockResolvedValueOnce({ count: 4 });
    db.pushTicket.findMany.mockResolvedValue([
      { id: 't1', deviceId: 'dev1', pushToken: TOKEN_A },
      { id: 't2', deviceId: 'dev2', pushToken: TOKEN_B },
      { id: 't3', deviceId: 'dev3', pushToken: TOKEN_B },
    ]);
    fake.getPushNotificationReceiptsAsync.mockResolvedValue({
      t1: { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
      t2: { status: 'ok' },
      // t3: not ready yet
    });
    const result = await checkPushReceipts({ now: NOW });
    expect(result).toEqual({ checked: 2, cleared: 1, expired: 4 });

    expect(db.pushTicket.deleteMany.mock.calls[0][0]).toEqual({ where: { createdAt: { lt: new Date(NOW.getTime() - 24 * 3600_000) } } });
    expect(db.pushTicket.findMany.mock.calls[0][0].where).toEqual({ createdAt: { lt: new Date(NOW.getTime() - 15 * 60_000) } });
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ id: 'dev1', pushToken: TOKEN_A }] },
      data: { pushToken: null },
    });
    expect(db.pushTicket.deleteMany).toHaveBeenLastCalledWith({ where: { id: { in: ['t1', 't2'] } } });
  });

  it('only forgets expired tickets while external services are off', async () => {
    external = false;
    expect(await checkPushReceipts({ now: NOW })).toEqual({ checked: 0, cleared: 0, expired: 0 });
    expect(db.pushTicket.findMany).not.toHaveBeenCalled();
  });
});

const put = (body: unknown) =>
  new NextRequest('http://localhost/api/mobile/push-token', {
    method: 'PUT',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

describe('PUT /api/mobile/push-token', () => {
  it('registers the token on the app’s own device, taking it from any other device', async () => {
    const res = await registerToken(put({ token: TOKEN_A }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, push: true });
    expect(db.mobileDevice.updateMany).toHaveBeenNthCalledWith(1, {
      where: { pushToken: TOKEN_A, NOT: { id: 'dev1' } },
      data: { pushToken: null },
    });
    expect(db.mobileDevice.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'dev1', userId: 'u1', revokedAt: null },
      data: { pushToken: TOKEN_A },
    });
  });

  it('will not take a token from another person’s live phone, but takes it from an ended session', async () => {
    // The route judges "live" by the real clock, not NOW: a phone signed in an hour ago.
    const live = { userId: 'u9', createdAt: new Date(Date.now() - HOUR) };
    db.mobileDevice.findUnique.mockResolvedValueOnce(device('devX', TOKEN_A, live));
    const res = await registerToken(put({ token: TOKEN_A }));
    expect(res.status).toBe(409);
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();

    db.mobileDevice.findUnique.mockResolvedValueOnce(device('devX', TOKEN_A, live, { suspendedAt: NOW }));
    expect((await registerToken(put({ token: TOKEN_A }))).status).toBe(200);
    db.mobileDevice.findUnique.mockResolvedValueOnce(device('devY', TOKEN_A, { userId: 'u1' }));
    expect((await registerToken(put({ token: TOKEN_A }))).status).toBe(200);
  });

  it('withdraws the token with null', async () => {
    const res = await registerToken(put({ token: null }));
    expect(await res.json()).toEqual({ success: true, push: false });
    expect(db.mobileDevice.updateMany).toHaveBeenCalledTimes(1);
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith({
      where: { id: 'dev1', userId: 'u1', revokedAt: null },
      data: { pushToken: null },
    });
  });

  it('refuses anything that is not an Expo token', async () => {
    for (const token of ['nope', 12, { a: 1 }]) {
      expect((await registerToken(put({ token }))).status).toBe(400);
    }
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
  });

  it('is for the app only', async () => {
    session = { userId: 'u1', method: 'password', channel: 'web', deviceId: null };
    expect((await registerToken(put({ token: TOKEN_A }))).status).toBe(400);
    session = null;
    expect((await registerToken(put({ token: TOKEN_A }))).status).toBe(401);
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
  });

  it('is refused for a device signed out meanwhile', async () => {
    db.mobileDevice.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 });
    expect((await registerToken(put({ token: TOKEN_A }))).status).toBe(401);
  });
});

describe('PATCH /api/notifications/settings', () => {
  const patch = (body: unknown) =>
    new NextRequest('http://localhost/api/notifications/settings', {
      method: 'PATCH',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });

  it('saves the push channel', async () => {
    db.userNotificationSettings.upsert.mockResolvedValue({ inApp: true, push: false, disabledTypes: [] });
    const res = await saveSettings(patch({ push: false }));
    expect(res.status).toBe(200);
    expect(db.userNotificationSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { push: false }, create: expect.objectContaining({ userId: 'u1', push: false, inApp: true }) }),
    );
  });

  it('refuses values that are not what they say', async () => {
    for (const body of [{ push: 'no' }, { inApp: 1 }, { disabledTypes: 'ALL' }, { disabledTypes: ['NOT_A_TYPE'] }]) {
      expect((await saveSettings(patch(body))).status).toBe(400);
    }
    expect(db.userNotificationSettings.upsert).not.toHaveBeenCalled();
  });
});
