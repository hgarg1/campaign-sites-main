/**
 * @jest-environment node
 *
 * PUSH-8: access that ends closes live sockets at once. Signing out names the session
 * (`control:session-ended:<key>`, 4401); a removal, a role change or a suspension names the
 * person (`control:access-changed:<user>`, 4403), never the person who did it.
 */
import { NextRequest } from 'next/server';

const waited: Promise<unknown>[] = [];
jest.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => void waited.push(p) }));

const db: any = {
  organizationMember: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), update: jest.fn(), delete: jest.fn() },
  organizationAncestry: { findMany: jest.fn() },
  mobileDevice: { updateMany: jest.fn() },
  user: { findUnique: jest.fn(), count: jest.fn(async () => 0), updateMany: jest.fn() },
  systemAdmin: { findMany: jest.fn(async () => []) },
  $transaction: jest.fn(async (fn: any) => fn(db)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ notifyOrgMembers: jest.fn(async () => undefined) }));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: jest.fn(async () => 'u-actor'),
  verifyOrgMember: jest.fn(async () => ({ role: 'OWNER' })),
  enforceSystemPolicy: jest.fn(async () => null),
  writeAuditLog: jest.fn(async () => undefined),
}));
jest.mock('@/lib/request-session', () => ({
  ...jest.requireActual('@/lib/request-session'),
  getRequestSession: jest.fn(),
}));

import { memoryTransport, setLiveTransportForTests } from '@/lib/live-bus';
import { deviceSessionKey, webSessionKey } from '@/lib/live-session-key';
import { roleHoldersAccessChanged } from '@/lib/live-publish';
import { createSessionToken } from '@/lib/session-auth';
import { topics } from '@/lib/live-topics';
import { SESSION_COOKIE } from '@/lib/session-cookie';
import { getRequestSession } from '@/lib/request-session';
import { changeUserLifecycle } from '@/lib/admin-user-lifecycle';
import { POST as webLogout } from '@/app/api/auth/logout/route';
import { POST as appLogout } from '@/app/api/mobile/auth/logout/route';
import { DELETE as signOutDevice } from '@/app/api/auth/devices/[deviceId]/route';
import { DELETE as removeMember, PATCH as changeRole } from '@/app/api/tenant/[orgId]/members/[memberId]/route';

let bus: ReturnType<typeof memoryTransport>;
const session = getRequestSession as jest.Mock;

/** Every topic sent, once the publishes handed to waitUntil have settled. */
async function heard(): Promise<string[]> {
  await Promise.all(waited.splice(0));
  return bus.sent.flatMap((m) => (JSON.parse(m) as { topics: string[] }).topics);
}
const control = (list: string[]) => list.filter((t) => t.startsWith('control:'));

const req = (method: string, init: { body?: unknown; cookie?: string; bearer?: string } = {}) =>
  new NextRequest('https://campaign-sites.com/api/x', {
    method,
    body: init.body ? JSON.stringify(init.body) : undefined,
    headers: {
      'content-type': 'application/json',
      ...(init.cookie ? { cookie: `${SESSION_COOKIE}=${init.cookie}` } : {}),
      ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}),
    },
  });

const member = { id: 'm1', organizationId: 'o1', userId: 'u-member', role: 'MEMBER', user: { id: 'u-member', name: 'Mo', email: 'mo@example.com' } };
const memberParams = { params: { orgId: 'o1', memberId: 'm1' } };

beforeEach(() => {
  jest.clearAllMocks();
  waited.length = 0;
  bus = memoryTransport();
  setLiveTransportForTests(bus);
  db.organizationMember.findUnique.mockResolvedValue(member);
  db.organizationMember.count.mockResolvedValue(2);
  db.organizationMember.update.mockResolvedValue({ ...member, role: 'ADMIN' });
  db.mobileDevice.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(() => setLiveTransportForTests(undefined));

describe('signing out ends that session’s sockets', () => {
  it('the web: its cookie’s session, by the hash of its token', async () => {
    const token = createSessionToken('u1', 'password');
    const res = await webLogout(req('POST', { cookie: token }));
    expect(res.status).toBe(200);
    expect(control(await heard())).toEqual([topics.control.sessionEnded(webSessionKey(token))]);
  });

  it('the web with a cookie that isn’t a signed token: nothing published, still signed out', async () => {
    expect((await webLogout(req('POST', { cookie: 'junk' }))).status).toBe(200);
    expect(await heard()).toEqual([]);
  });

  it('the web without a cookie: nothing to end, still signed out', async () => {
    expect((await webLogout(req('POST'))).status).toBe(200);
    expect(await heard()).toEqual([]);
  });

  it('the app: its own device, and only once it was signed out', async () => {
    session.mockResolvedValue({ userId: 'u1', channel: 'mobile', deviceId: 'dev1', method: 'password' });
    expect((await appLogout(req('POST', { bearer: 'app-token' }))).status).toBe(200);
    const once = await heard();
    expect(control(once)).toEqual([topics.control.sessionEnded(deviceSessionKey('dev1'))]);
    expect(once).toContain(topics.user('u1').devices);

    bus.sent.length = 0;
    db.mobileDevice.updateMany.mockResolvedValue({ count: 0 });
    expect((await appLogout(req('POST', { bearer: 'app-token' }))).status).toBe(200);
    expect(control(await heard())).toEqual([]);
  });

  it('another of your phones, signed out from elsewhere: that phone’s session', async () => {
    session.mockResolvedValue({ userId: 'u1', channel: 'web', deviceId: null, method: 'password' });
    const res = await signOutDevice(req('DELETE', { cookie: 'web-token-1' }), { params: { deviceId: 'dev2' } });
    expect(res.status).toBe(200);
    expect(control(await heard())).toEqual([topics.control.sessionEnded('d-dev2')]);
  });
});

describe('access that shrinks re-tickets the person it shrank for', () => {
  it('removal from an organization: the removed member, not the one who removed them', async () => {
    expect((await removeMember(req('DELETE'), memberParams)).status).toBe(204);
    const list = control(await heard());
    expect(list).toEqual([topics.control.accessChanged('u-member')]);
    expect(list).not.toContain(topics.control.accessChanged('u-actor'));
  });

  it('a role change re-tickets its member; the same role again does not', async () => {
    expect((await changeRole(req('PATCH', { body: { role: 'ADMIN' } }), memberParams)).status).toBe(200);
    expect(control(await heard())).toEqual([topics.control.accessChanged('u-member')]);

    bus.sent.length = 0;
    expect((await changeRole(req('PATCH', { body: { role: 'MEMBER' } }), memberParams)).status).toBe(200);
    expect(control(await heard())).toEqual([]);
  });

  it('suspending a person, once it commits; a refused suspension publishes nothing', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', email: 'u2@example.com', name: 'U2', role: 'USER', deletedAt: null, suspendedAt: null });
    db.user.updateMany.mockResolvedValue({ count: 1 });
    expect(await changeUserLifecycle('suspend', 'u2', 'admin1')).toMatchObject({ ok: true });
    expect(control(await heard())).toEqual([topics.control.accessChanged('u2')]);

    bus.sent.length = 0;
    db.user.updateMany.mockResolvedValue({ count: 0 });
    expect(await changeUserLifecycle('suspend', 'u2', 'admin1')).toMatchObject({ ok: false, status: 409 });
    expect(control(await heard())).toEqual([]);
  });

  it('without a bus, nothing is looked up', async () => {
    setLiveTransportForTests(null);
    await roleHoldersAccessChanged('r1');
    expect(db.systemAdmin.findMany).not.toHaveBeenCalled();
  });
});
