/**
 * @jest-environment node
 *
 * The batch suspend follows the single suspend's rules for each organization
 * (lib/admin-org-status): its claim, only active ones, a conditional write, the
 * platform as author, one audit and one event each. Before, it suspended
 * whatever it was given, deactivated and deleted ones included, and kept an
 * owner's suspendedByOrgId, so that owner's REACTIVATE could lift it.
 */
import { NextRequest } from 'next/server';

let userId: string | null = 'admin1';
const allowed = jest.fn(async (..._a: unknown[]) => true);
const audit = jest.fn(async (..._a: unknown[]) => undefined);
const change = jest.fn();

jest.mock('@/lib/request-session', () => ({ getRequestUserId: async () => userId }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: (...a: unknown[]) => allowed(...a) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => audit(...a) }));
jest.mock('@/lib/admin-org-status', () => ({ changeOrganizationStatus: (...a: unknown[]) => change(...a) }));

import { POST } from '@/app/api/admin/organizations/batch/suspend/route';

const post = (body: unknown) =>
  POST(new NextRequest('http://localhost/api/admin/organizations/batch/suspend', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));

beforeEach(() => {
  jest.clearAllMocks();
  userId = 'admin1';
  allowed.mockImplementation(async () => true);
  change.mockImplementation(async ({ orgId }: { orgId: string }) =>
    orgId === 'gone'
      ? { ok: false, status: 404, error: 'Organization not found' }
      : orgId === 'off'
        ? { ok: false, status: 409, error: 'Only an active organization can be suspended' }
        : { ok: true, organization: { id: orgId, name: orgId, ownStatus: 'SUSPENDED' } },
  );
});

it('signs in and the suspend claim come first', async () => {
  userId = null;
  expect((await post({ orgIds: ['a'], justification: 'x' })).status).toBe(401);
  userId = 'admin1';
  allowed.mockImplementation(async () => false);
  expect((await post({ orgIds: ['a'], justification: 'x' })).status).toBe(403);
  expect(allowed).toHaveBeenCalledWith('admin1', 'system_admin_portal:organizations:suspend');
  expect(change).not.toHaveBeenCalled();
});

it('each goes through the single suspend; refused ones are listed with why', async () => {
  const res = await post({ orgIds: ['a', 'off', 'gone', 'a'], justification: ' Fraud ring ' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    success: true,
    suspendedCount: 1,
    failedCount: 2,
    suspended: ['a'],
    failed: [
      { orgId: 'off', reason: 'Only an active organization can be suspended' },
      { orgId: 'gone', reason: 'Organization not found' },
    ],
  });
  expect(change).toHaveBeenCalledTimes(3); // once each: the repeated id is not suspended twice
  expect(change).toHaveBeenCalledWith({ action: 'suspend', orgId: 'a', actorId: 'admin1', justification: 'Fraud ring', changes: { batch: true } });
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'BATCH_SUSPEND_ORGANIZATIONS', changes: { suspendedCount: 1, failedCount: 2, suspendedIds: ['a'] } }));
});

it('one that throws is listed and audited; the rest still go', async () => {
  change.mockImplementationOnce(async () => {
    throw new Error('deadlock');
  });
  const body = await (await post({ orgIds: ['x', 'y'], justification: 'r' })).json();
  expect(body).toMatchObject({ suspended: ['y'], failed: [{ orgId: 'x', reason: 'Unexpected error' }] });
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'BATCH_SUSPEND_ORGANIZATIONS_ITEM_FAILED', resourceId: 'x', errorMessage: 'deadlock' }));
});

it('refuses a body that isn’t a short list of ids with a justification', async () => {
  for (const body of [
    {},
    { orgIds: [], justification: 'x' },
    { orgIds: 'a', justification: 'x' },
    { orgIds: [1], justification: 'x' },
    { orgIds: ['a b'], justification: 'x' },
    { orgIds: Array.from({ length: 101 }, (_, i) => `o${i}`), justification: 'x' },
    { orgIds: ['a'] },
    { orgIds: ['a'], justification: '   ' },
    { orgIds: ['a'], justification: 'x'.repeat(1001) },
  ]) {
    expect((await post(body)).status).toBe(400);
  }
  expect(change).not.toHaveBeenCalled();
});
