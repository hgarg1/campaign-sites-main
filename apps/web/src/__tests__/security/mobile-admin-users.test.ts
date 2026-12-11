/**
 * @jest-environment node
 *
 * MOB-31: Users in the admin workspace. Each route behind requireMobileAdmin
 * with the web's claim; actions need a reason (checked before the step-up is
 * used up); suspend and device sign-out need the passkey step-up for that
 * very target; the web's lifecycle rules decide; audited with the web's
 * names, plus the channel and device.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body, json: async () => body }) },
}));
const mockGuard = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({
  CAPABILITY_CLAIMS: {
    users: 'system_admin_portal:users:read',
    suspendUsers: 'system_admin_portal:users:suspend',
    reinstateUsers: 'system_admin_portal:users:unsuspend',
    signOutDevices: 'system_admin_portal:security:manage_sessions',
  },
  requireMobileAdmin: (...a: unknown[]) => mockGuard(...a),
  mobileChanges: (deviceId: string, extra: Record<string, unknown> = {}) => ({ ...extra, channel: 'mobile', deviceId }),
}));
const mockStepUp = jest.fn();
jest.mock('@/lib/mobile-step-up', () => ({ requireStepUp: (...a: unknown[]) => mockStepUp(...a) }));
const mockLifecycle = jest.fn();
jest.mock('@/lib/admin-user-lifecycle', () => ({ changeUserLifecycle: (...a: unknown[]) => mockLifecycle(...a) }));
const mockList = jest.fn();
jest.mock('@/lib/admin-users', () => ({ listAdminUsers: (...a: unknown[]) => mockList(...a) }));
const mockDetail = jest.fn();
jest.mock('@/lib/admin-user-detail', () => ({ getAdminUserDetail: (...a: unknown[]) => mockDetail(...a) }));
jest.mock('@/lib/admin-passkeys', () => ({ MAX_JUSTIFICATION: 500 }));
const mockDevices = jest.fn();
const mockSignOut = jest.fn();
jest.mock('@/lib/mobile-devices', () => ({
  listSignedInDevices: (...a: unknown[]) => mockDevices(...a),
  signOutDeviceAsAdmin: (...a: unknown[]) => mockSignOut(...a),
  deviceLabel: (d: { name: string | null; platform: string }) => d.name ?? (d.platform === 'ios' ? 'iPhone' : 'Phone'),
}));
const mockAudit = jest.fn();
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => mockAudit(...a) }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { GET as LIST } from '@/app/api/mobile/admin/users/route';
import { GET as DETAIL } from '@/app/api/mobile/admin/users/[id]/route';
import { POST as SUSPEND } from '@/app/api/mobile/admin/users/[id]/suspend/route';
import { POST as REINSTATE } from '@/app/api/mobile/admin/users/[id]/reinstate/route';
import { POST as SIGN_OUT } from '@/app/api/mobile/admin/users/[id]/devices/[deviceId]/sign-out/route';
import { readReason } from '@/lib/mobile-admin-users';

type Res = { status: number; body: Record<string, unknown> };
const ME = { ok: true, userId: 'admin1', deviceId: 'dev-mine', permissions: { allowedClaims: [] } };
const REASON = 'Reported compromised by the campaign';
const post = (body: unknown) => ({ json: async () => body }) as never;
const get = (url: string) => ({ nextUrl: new URL(url, 'https://campaign-sites.com') }) as never;
const TARGET = { id: 'u2', email: 'pat@example.org', name: 'Pat' };

beforeEach(() => {
  jest.clearAllMocks();
  mockGuard.mockResolvedValue(ME);
  mockStepUp.mockResolvedValue(null);
  mockAudit.mockResolvedValue(undefined);
});

describe('the guard', () => {
  it('each route asks for the web’s claim, and answers its refusal as is', async () => {
    const refusal = { status: 403, body: { code: 'missing_claim' } };
    mockGuard.mockResolvedValue({ ok: false, error: refusal });
    expect(await LIST(get('/x'))).toBe(refusal);
    expect(await DETAIL(get('/x'), { params: { id: 'u2' } })).toBe(refusal);
    expect(await SUSPEND(post({ justification: REASON }), { params: { id: 'u2' } })).toBe(refusal);
    expect(await REINSTATE(post({ justification: REASON }), { params: { id: 'u2' } })).toBe(refusal);
    expect(await SIGN_OUT(post({ justification: REASON }), { params: { id: 'u2', deviceId: 'd9' } })).toBe(refusal);
    expect(mockGuard.mock.calls.map((c) => c[1])).toEqual([
      'system_admin_portal:users:read',
      'system_admin_portal:users:read',
      'system_admin_portal:users:suspend',
      'system_admin_portal:users:unsuspend',
      'system_admin_portal:security:manage_sessions',
    ]);
    expect(mockLifecycle).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    // A refusal for want of the claim is audited on the person, with the web's name.
    expect(mockGuard.mock.calls[2][2]).toEqual({ action: 'SUSPEND_USER_DENIED', resourceType: 'User', resourceId: 'u2', resourceName: 'User u2' });
    expect(mockGuard.mock.calls[3][2]).toEqual({ action: 'UNSUSPEND_USER_DENIED', resourceType: 'User', resourceId: 'u2', resourceName: 'User u2' });
  });
});

describe('a reason', () => {
  it('is at least 10 characters, trimmed and capped as on the web', () => {
    expect(readReason({ justification: '  too short ' })).toBeNull();
    expect(readReason({ justification: 'x'.repeat(9) })).toBeNull();
    expect(readReason({ justification: 42 })).toBeNull();
    expect(readReason(null)).toBeNull();
    expect(readReason({ justification: `  ${REASON}  ` })).toBe(REASON);
    expect(readReason({ justification: 'y'.repeat(900) })).toHaveLength(500);
  });

  it('is checked before the step-up, so a request without one doesn’t use up the confirmation', async () => {
    const res = (await SUSPEND(post({ justification: 'no' }), { params: { id: 'u2' } })) as unknown as Res;
    expect(res.status).toBe(400);
    const res2 = (await SIGN_OUT(post({}), { params: { id: 'u2', deviceId: 'd9' } })) as unknown as Res;
    expect(res2.status).toBe(400);
    // A body that isn't JSON at all.
    const broken = { json: async () => { throw new SyntaxError('Unexpected token'); } } as never;
    expect(((await SUSPEND(broken, { params: { id: 'u2' } })) as unknown as Res).status).toBe(400);
    expect(mockStepUp).not.toHaveBeenCalled();
  });
});

describe('the list and the user', () => {
  it('searches as the web’s list does, without the web-only fields', async () => {
    mockList.mockResolvedValue({
      data: [{ id: 'u2', email: 'pat@example.org', name: 'Pat', role: 'USER', status: 'active', organizationCount: 1, websiteCount: 3, createdAt: 'c', lastLogin: null }],
      pagination: { page: 2, pageSize: 25, total: 26 },
    });
    const res = (await LIST(get(`/api/mobile/admin/users?q=${encodeURIComponent('  pat ')}&page=2`))) as unknown as Res;
    expect(mockList).toHaveBeenCalledWith({ search: 'pat' }, 2, 25);
    expect(res.body).toEqual({
      users: [{ id: 'u2', email: 'pat@example.org', name: 'Pat', role: 'USER', status: 'active', lastLogin: null, organizationCount: 1 }],
      total: 26,
      page: 2,
      pageSize: 25,
    });
  });

  it('an empty search is no filter; a bad page is page 1; both are capped', async () => {
    mockList.mockResolvedValue({ data: [], pagination: { page: 1, pageSize: 25, total: 0 } });
    await LIST(get('/api/mobile/admin/users?page=-4'));
    expect(mockList).toHaveBeenLastCalledWith({ search: null }, 1, 25);
    await LIST(get(`/api/mobile/admin/users?page=99999&q=${'a'.repeat(300)}`));
    expect(mockList).toHaveBeenLastCalledWith({ search: 'a'.repeat(100) }, 10_000, 25);
  });

  it('an error is a plain 500, for the list and the user', async () => {
    mockList.mockRejectedValue(new Error('db down: secret detail'));
    expect(await LIST(get('/x'))).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t search users. Try again.' } }));
    mockDetail.mockRejectedValue(new Error('db down: secret detail'));
    mockDevices.mockResolvedValue([]);
    expect(await DETAIL(get('/x'), { params: { id: 'u2' } })).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t load this user. Try again.' } }));
  });

  it('shows a user with their phones; an inactive admin record lists no roles', async () => {
    mockDetail.mockResolvedValue({
      id: 'u2', email: 'pat@example.org', name: 'Pat', role: 'ADMIN', status: 'suspended', createdAt: 'c', lastLogin: 'l',
      suspendedAt: 's', suspendedBy: { id: 'a', name: null, email: 'boss@example.org' }, passkeyCount: 2,
      passwordChangedAt: 'p', deletedAt: null, websiteCount: 4, organizationCount: 1,
      organizations: [{ id: 'o1', name: 'County Party', memberRole: 'OWNER' }],
      systemAdmin: { id: 'sa', isActive: false, roles: [{ id: 'r', name: 'Support' }] },
      activity: [{ secret: 'not for the app' }],
    });
    mockDevices.mockResolvedValue([{ id: 'd9', platform: 'ios', name: null, appVersion: '1.2.0', signedInAt: 'si', lastSeenAt: null }]);
    const res = (await DETAIL(get('/x'), { params: { id: 'u2' } })) as unknown as Res;
    // Nothing more than this (not the activity feed, not when the password changed).
    expect(res.body).toStrictEqual({
      id: 'u2', email: 'pat@example.org', name: 'Pat', role: 'ADMIN', status: 'suspended', createdAt: 'c', lastLogin: 'l',
      suspendedAt: 's', suspendedBy: 'boss@example.org', passkeyCount: 2,
      organizations: [{ id: 'o1', name: 'County Party', role: 'OWNER' }],
      adminRoles: [],
      devices: [{ id: 'd9', label: 'iPhone', platform: 'ios', appVersion: '1.2.0', signedInAt: 'si', lastSeenAt: null }],
    });
  });

  it('an unknown user is a 404', async () => {
    mockDetail.mockResolvedValue(null);
    mockDevices.mockResolvedValue([]);
    expect(((await DETAIL(get('/x'), { params: { id: 'nope' } })) as unknown as Res).status).toBe(404);
  });
});

describe('suspend and unsuspend', () => {
  it('suspend needs the step-up for this user, then follows the web’s rules and audit', async () => {
    mockLifecycle.mockResolvedValue({ ok: true, user: TARGET });
    const res = (await SUSPEND(post({ justification: REASON }), { params: { id: 'u2' } })) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { status: 'suspended' } });
    expect(mockStepUp).toHaveBeenCalledWith(ME, { action: 'suspend_user', target: 'u2' });
    expect(mockLifecycle).toHaveBeenCalledWith('suspend', 'u2', 'admin1');
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SUSPEND_USER', resourceId: 'u2', resourceName: 'Pat (pat@example.org)', performedBy: 'admin1', justification: REASON, status: 'success', changes: { channel: 'mobile', deviceId: 'dev-mine' } }),
    );
  });

  it('without the step-up nothing changes, and the attempt is audited', async () => {
    const need = { status: 403, body: { code: 'step_up_required' } };
    mockStepUp.mockResolvedValue(need);
    expect(await SUSPEND(post({ justification: REASON }), { params: { id: 'u2' } })).toBe(need);
    expect(mockLifecycle).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith({
      action: 'SUSPEND_USER_DENIED',
      resourceType: 'User',
      resourceId: 'u2',
      resourceName: 'User u2',
      performedBy: 'admin1',
      justification: REASON,
      status: 'failure',
      errorMessage: 'Step-up required',
      changes: { channel: 'mobile', deviceId: 'dev-mine' },
    });
  });

  it('the web’s refusals (yourself, the last Global_Admin) come back, audited as failures', async () => {
    mockLifecycle.mockResolvedValue({ ok: false, status: 409, error: 'Cannot suspend the last active global admin', user: TARGET });
    const res = (await SUSPEND(post({ justification: REASON }), { params: { id: 'u2' } })) as unknown as Res;
    expect(res).toMatchObject({ status: 409, body: { error: 'Cannot suspend the last active global admin' } });
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'SUSPEND_USER_FAILED', status: 'failure', errorMessage: 'Cannot suspend the last active global admin' }));
  });

  it('unsuspend needs a reason but no step-up', async () => {
    mockLifecycle.mockResolvedValue({ ok: true, user: TARGET });
    const res = (await REINSTATE(post({ justification: REASON }), { params: { id: 'u2' } })) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { status: 'active' } });
    expect(mockStepUp).not.toHaveBeenCalled();
    expect(mockLifecycle).toHaveBeenCalledWith('unsuspend', 'u2', 'admin1');
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'UNSUSPEND_USER', changes: { channel: 'mobile', deviceId: 'dev-mine' } }));
  });

  it('an error is a plain 500, audited with the web’s _ERROR name', async () => {
    mockLifecycle.mockRejectedValue(new Error('db down: secret detail'));
    const res = (await REINSTATE(post({ justification: REASON }), { params: { id: 'u2' } })) as unknown as Res;
    expect(res).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t unsuspend this user. Try again.' } }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'UNSUSPEND_USER_ERROR', resourceId: 'u2', status: 'failure', changes: { channel: 'mobile', deviceId: 'dev-mine' } }));
    mockAudit.mockClear();
    const res2 = (await SUSPEND(post({ justification: REASON }), { params: { id: 'u2' } })) as unknown as Res;
    expect(res2).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t suspend this user. Try again.' } }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'SUSPEND_USER_ERROR' }));
  });
});

describe('signing a phone out', () => {
  it('needs the step-up for that device, then the web’s rules, with the channel in the audit', async () => {
    mockSignOut.mockResolvedValue({ ok: true });
    const res = (await SIGN_OUT(post({ justification: REASON }), { params: { id: 'u2', deviceId: 'd9' } })) as unknown as Res;
    expect(res).toMatchObject({ status: 200, body: { status: 'signed_out' } });
    expect(mockStepUp).toHaveBeenCalledWith(ME, { action: 'sign_out_device', target: 'd9' });
    expect(mockSignOut).toHaveBeenCalledWith({ actorId: 'admin1', userId: 'u2', deviceId: 'd9', justification: REASON, changes: { channel: 'mobile', deviceId: 'dev-mine' } });
  });

  it('never the phone asking, and that doesn’t use up a confirmation', async () => {
    const res = (await SIGN_OUT(post({ justification: REASON }), { params: { id: 'admin1', deviceId: 'dev-mine' } })) as unknown as Res;
    expect(res.status).toBe(409);
    expect(mockStepUp).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('without the step-up for that device, nothing changes, and the attempt is audited', async () => {
    const need = { status: 403, body: { code: 'step_up_required' } };
    mockStepUp.mockResolvedValue(need);
    expect(await SIGN_OUT(post({ justification: REASON }), { params: { id: 'u2', deviceId: 'd9' } })).toBe(need);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'MOBILE_DEVICE_SIGN_OUT_DENIED', resourceType: 'MobileDevice', resourceId: 'd9', errorMessage: 'Step-up required' }));
  });

  it('an error is a plain 500', async () => {
    mockSignOut.mockRejectedValue(new Error('db down: secret detail'));
    const res = (await SIGN_OUT(post({ justification: REASON }), { params: { id: 'u2', deviceId: 'd9' } })) as unknown as Res;
    expect(res).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t sign this device out. Try again.' } }));
  });

  it('another Global Admin’s phones are theirs (the web’s refusal comes back)', async () => {
    mockSignOut.mockResolvedValue({ ok: false, status: 403, error: 'Another Global Admin’s phones can only be signed out by them.' });
    const res = (await SIGN_OUT(post({ justification: REASON }), { params: { id: 'ga2', deviceId: 'd9' } })) as unknown as Res;
    expect(res.status).toBe(403);
  });
});
