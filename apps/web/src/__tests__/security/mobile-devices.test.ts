/**
 * @jest-environment node
 *
 * MOB-4: people see and sign out the phones they are signed in on; admins see a
 * user's phones and sign one out with a reason, audited.
 */
import { NextRequest } from 'next/server';

const db: any = {
  mobileDevice: { findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn() },
  // Who is a Global Admin: the RBAC role on an active SystemAdmin (lib/admin-user-lifecycle).
  systemAdmin: { count: jest.fn() },
};
const audit = jest.fn(async () => undefined);
const requireAdmin = jest.fn();
let session: any = null;

jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => audit(...(a as [])) }));
jest.mock('@/lib/security-config', () => ({ sessionMaxAgeSeconds: async () => 7 * 24 * 3600 }));
const logInfo = jest.fn();
jest.mock('@/lib/logger', () => ({ logger: { info: (...a: unknown[]) => logInfo(...a), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: (...a: unknown[]) => requireAdmin(...a) }));
jest.mock('@/lib/request-session', () => ({
  getRequestSession: async (_req: unknown, opts?: { allowMobile?: boolean }) =>
    session && (session.channel === 'web' || opts?.allowMobile) ? session : null,
}));

import { listSignedInDevices, signOutDeviceAsAdmin } from '@/lib/mobile-devices';
import { GET as listMine } from '@/app/api/auth/devices/route';
import { DELETE as signOutMine } from '@/app/api/auth/devices/[deviceId]/route';
import { GET as listUsers } from '@/app/api/admin/users/[id]/devices/route';
import { DELETE as adminSignOut } from '@/app/api/admin/users/[id]/devices/[deviceId]/route';

const req = (url: string, init: RequestInit = {}) => new NextRequest(`http://localhost${url}`, init as never);
const del = (url: string, body: unknown) =>
  req(url, { method: 'DELETE', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

const row = { id: 'dev1', platform: 'ios', name: 'Sam’s iPhone', appVersion: '1.0.0', createdAt: new Date(), lastSeenAt: null };

beforeEach(() => {
  jest.clearAllMocks();
  session = { userId: 'u1', method: 'passkey', channel: 'web', deviceId: null };
  db.mobileDevice.findMany.mockResolvedValue([row]);
  db.mobileDevice.updateMany.mockResolvedValue({ count: 1 });
  requireAdmin.mockResolvedValue({ ok: true, userId: 'admin1' });
  db.systemAdmin.count.mockResolvedValue(0);
});

describe('listing signed-in phones', () => {
  it('lists only phones not signed out and still within the sign-in length', async () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    const devices = await listSignedInDevices('u1', now);
    expect(db.mobileDevice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1', revokedAt: null, createdAt: { gt: new Date(now - 7 * 24 * 3600 * 1000) } },
      })
    );
    expect(devices[0]).toMatchObject({ id: 'dev1', name: 'Sam’s iPhone', signedInAt: expect.any(String), lastSeenAt: null });
  });

  it('shows your own phones, on the web and in the app, and marks the one asking', async () => {
    let res = await listMine(req('/api/auth/devices'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ devices: [{ id: 'dev1' }], currentDeviceId: null });
    session = { userId: 'u1', method: 'passkey', channel: 'mobile', deviceId: 'dev1' };
    res = await listMine(req('/api/auth/devices'));
    expect((await res.json()).currentDeviceId).toBe('dev1');
    expect(db.mobileDevice.findMany.mock.calls[1][0].where.userId).toBe('u1');
  });

  it('needs a session', async () => {
    session = null;
    expect((await listMine(req('/api/auth/devices'))).status).toBe(401);
  });
});

describe('signing out your own phone', () => {
  it('signs out only your own device', async () => {
    const res = await signOutMine(del('/api/auth/devices/dev1', {}), { params: { deviceId: 'dev1' } });
    expect(res.status).toBe(200);
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'dev1', userId: 'u1', revokedAt: null } })
    );
    expect(logInfo).toHaveBeenCalledWith('Phone signed out by its owner', 'auth', { userId: 'u1', deviceId: 'dev1', from: 'web' });
  });

  it('records a phone signing out its owner’s other phones', async () => {
    session = { userId: 'u1', method: 'passkey', channel: 'mobile', deviceId: 'dev9' };
    const res = await signOutMine(del('/api/auth/devices/dev1', {}), { params: { deviceId: 'dev1' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ signedOutThisDevice: false });
    expect(logInfo).toHaveBeenCalledWith('Phone signed out by its owner', 'auth', expect.objectContaining({ from: 'app on device dev9' }));
  });

  it('says not found for someone else’s device, or one already signed out', async () => {
    db.mobileDevice.updateMany.mockResolvedValue({ count: 0 });
    const res = await signOutMine(del('/api/auth/devices/other', {}), { params: { deviceId: 'other' } });
    expect(res.status).toBe(404);
  });

  it('needs a session', async () => {
    session = null;
    const res = await signOutMine(del('/api/auth/devices/dev1', {}), { params: { deviceId: 'dev1' } });
    expect(res.status).toBe(401);
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
  });
});

describe('an admin and a user’s phones', () => {
  it('lists them with users:read, like the rest of the user page', async () => {
    const res = await listUsers(req('/api/admin/users/u2/devices'), { params: { id: 'u2' } });
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:users:read');
    expect(res.status).toBe(200);
    expect(db.mobileDevice.findMany.mock.calls[0][0].where.userId).toBe('u2');
  });

  it('signs one out with security:manage_sessions and a reason, and audits it', async () => {
    db.mobileDevice.findFirst.mockResolvedValue({ ...row, revokedAt: null, user: { email: 'sam@example.com', name: 'Sam' } });
    const res = await adminSignOut(del('/api/admin/users/u2/devices/dev1', { justification: 'Reported lost on a support call' }), {
      params: { id: 'u2', deviceId: 'dev1' },
    });
    expect(res.status).toBe(200);
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:security:manage_sessions');
    expect(db.mobileDevice.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'dev1', userId: 'u2' } }));
    expect(db.mobileDevice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dev1', userId: 'u2', revokedAt: null },
        data: expect.objectContaining({ revokedByUserId: 'admin1', pushToken: null }),
      })
    );
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'MOBILE_DEVICE_SIGNED_OUT',
        resourceId: 'dev1',
        resourceName: 'Sam’s iPhone for Sam',
        performedBy: 'admin1',
        justification: 'Reported lost on a support call',
      })
    );
  });

  it('refuses without the claim, and changes nothing', async () => {
    requireAdmin.mockResolvedValue({ ok: false, error: new Response(null, { status: 403 }) });
    const res = await adminSignOut(del('/api/admin/users/u2/devices/dev1', { justification: 'Reported lost on a call' }), {
      params: { id: 'u2', deviceId: 'dev1' },
    });
    expect(res.status).toBe(403);
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
  });

  it('refuses without a real reason', async () => {
    for (const body of [{}, { justification: 'lost' }]) {
      const res = await adminSignOut(del('/api/admin/users/u2/devices/dev1', body), { params: { id: 'u2', deviceId: 'dev1' } });
      expect(res.status).toBe(400);
    }
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
  });

  it('refuses, and audits the attempt, to sign out another Global Admin’s phone', async () => {
    db.mobileDevice.findFirst.mockResolvedValue({ ...row, revokedAt: null, user: { email: 'g@example.com', name: 'Gia' } });
    db.systemAdmin.count.mockResolvedValue(1);
    const res = await adminSignOut(del('/api/admin/users/u2/devices/dev1', { justification: 'Reported lost on a support call' }), {
      params: { id: 'u2', deviceId: 'dev1' },
    });
    expect(res.status).toBe(403);
    expect(db.mobileDevice.updateMany).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'MOBILE_DEVICE_SIGN_OUT_DENIED', status: 'failure', performedBy: 'admin1' }));
    // Their own phones, from this route, are theirs to sign out.
    expect(
      await signOutDeviceAsAdmin({ actorId: 'u2', userId: 'u2', deviceId: 'dev1', justification: 'Lost it on the train' })
    ).toEqual({ ok: true });
    expect(db.systemAdmin.count).toHaveBeenCalledWith({ where: { userId: 'u2', isActive: true, roleAssignments: { some: { role: { name: 'Global_Admin' } } } } });
  });

  it('a portal account’s type alone (GLOBAL_ADMIN) protects nothing: the RBAC role does', async () => {
    db.mobileDevice.findFirst.mockResolvedValue({ ...row, revokedAt: null, user: { email: 'p@example.com', name: 'Pat' } });
    const res = await adminSignOut(del('/api/admin/users/u2/devices/dev1', { justification: 'Reported lost on a support call' }), {
      params: { id: 'u2', deviceId: 'dev1' },
    });
    expect(res.status).toBe(200);
  });

  it('from the app, adds its channel to the audit, never in place of whose phone it was (MOB-31)', async () => {
    db.mobileDevice.findFirst.mockResolvedValue({ ...row, revokedAt: null, user: { email: 'sam@example.com', name: 'Sam', role: 'USER' } });
    db.mobileDevice.updateMany.mockResolvedValue({ count: 1 });
    await signOutDeviceAsAdmin({ actorId: 'admin1', userId: 'u2', deviceId: 'dev1', justification: 'Reported lost', changes: { channel: 'mobile', deviceId: 'dev-mine', userId: 'forged' } });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ changes: { channel: 'mobile', deviceId: 'dev-mine', userId: 'u2' } }));
  });

  it('says not found for a device of another user, and conflict for one already signed out', async () => {
    db.mobileDevice.findFirst.mockResolvedValue(null);
    expect(
      await signOutDeviceAsAdmin({ actorId: 'admin1', userId: 'u2', deviceId: 'devX', justification: 'Reported lost' })
    ).toMatchObject({ ok: false, status: 404 });
    db.mobileDevice.findFirst.mockResolvedValue({ ...row, revokedAt: new Date(), user: { email: 'a@b.c', name: null } });
    expect(
      await signOutDeviceAsAdmin({ actorId: 'admin1', userId: 'u2', deviceId: 'dev1', justification: 'Reported lost' })
    ).toMatchObject({ ok: false, status: 409 });
    expect(audit).not.toHaveBeenCalled();
  });
});
