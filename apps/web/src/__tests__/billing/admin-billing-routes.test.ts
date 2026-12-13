/**
 * @jest-environment node
 *
 * BILL-18 and BILL-22 routes: the claim each needs, a reason, an audit row for every attempt
 * (refused ones too), and nothing done without Stripe and its webhook secret.
 */
type Row = Record<string, any>;

const requireAdmin = jest.fn(async (_claim: string) => ({ ok: true, userId: 'admin1' }) as Row);
jest.mock('@/lib/require-admin', () => ({ requireAdmin: (c: string) => requireAdmin(c) }));
const audit = jest.fn(async (_a: Row) => undefined);
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (a: Row) => audit(a) }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/database', () => ({ prisma: { organization: { count: jest.fn(async () => 2) } } }));
const offerEnterprise = jest.fn();
const withdrawEnterprise = jest.fn();
jest.mock('@/lib/billing/enterprise', () => ({
  offerEnterprise: (...a: unknown[]) => offerEnterprise(...a),
  withdrawEnterprise: (...a: unknown[]) => withdrawEnterprise(...a),
}));
let connected = true;
jest.mock('@/lib/billing/stripe', () => ({
  stripeClient: () => (connected ? { stripe: true } : null),
  stripeWebhookSecret: () => (connected ? 'whsec_x' : null),
}));
const setLaunch = jest.fn();
jest.mock('@/lib/billing/launch', () => ({
  MANUAL_STEPS: ['a', 'b'],
  launchChecklist: jest.fn(async () => [{ key: 'database', ok: true, label: 'x', detail: 'y' }]),
  setLaunch: (...a: unknown[]) => setLaunch(...a),
}));
jest.mock('@/lib/billing/entitlements', () => ({ billingConfig: jest.fn(async () => ({ enforce: false, defaultPlan: 'free' })) }));
jest.mock('@/lib/billing/admin', () => ({ text: (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null) }));

import { DELETE as withdraw, POST as offer } from '@/app/api/admin/organizations/[orgId]/billing/enterprise/route';
import { GET as launchGet, POST as launchPost } from '@/app/api/admin/billing/launch/route';
import { NextRequest } from 'next/server';

const req = (body: unknown, method = 'POST') => new NextRequest('http://x/api', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const params = { params: { orgId: 'org1' } };

beforeEach(() => {
  jest.clearAllMocks();
  connected = true;
});

describe('Enterprise price route', () => {
  it('needs billing:write, and answers with the guard’s refusal', async () => {
    requireAdmin.mockResolvedValueOnce({ ok: false, error: new Response(null, { status: 403 }) });
    expect((await offer(req({ amountUsd: 1, interval: 'year', reason: 'x' }), params)).status).toBe(403);
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:billing:write');
    expect(offerEnterprise).not.toHaveBeenCalled();
  });

  it('sets the price and audits it with the reason', async () => {
    offerEnterprise.mockResolvedValue({ ok: true, changes: { priceId: 'price_1', amountUsd: 12000, interval: 'year' } });
    const res = await offer(req({ amountUsd: 12000, interval: 'year', reason: 'Signed order form' }), params);
    expect(res.status).toBe(200);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      action: 'BILLING_ENTERPRISE_PRICE', resourceId: 'org1', status: 'success', justification: 'Signed order form', performedBy: 'admin1',
      changes: expect.objectContaining({ priceId: 'price_1', reason: 'Signed order form' }),
    }));
  });

  it('a refusal, a missing reason and a missing Stripe are answered, the first two audited', async () => {
    offerEnterprise.mockResolvedValue({ ok: false, status: 409, error: 'already pays' });
    expect((await offer(req({ amountUsd: 1, interval: 'year', reason: 'x' }), params)).status).toBe(409);
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'failure', errorMessage: 'already pays', changes: { attempted: { amountUsd: 1, interval: 'year' } } }));
    expect((await offer(req({ amountUsd: 1, interval: 'year' }), params)).status).toBe(400);
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'failure', errorMessage: 'A reason is required' }));
    connected = false;
    expect((await offer(req({ amountUsd: 1, interval: 'year', reason: 'x' }), params)).status).toBe(503);
    expect(offerEnterprise).toHaveBeenCalledTimes(1);
  });

  it('withdraws, audited as such; a Stripe failure is a 502, audited', async () => {
    withdrawEnterprise.mockResolvedValue({ ok: true, changes: { previous: { priceId: 'price_1' } } });
    expect((await withdraw(req({ reason: 'Deal fell through' }, 'DELETE'), params)).status).toBe(200);
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'BILLING_ENTERPRISE_WITHDRAW', status: 'success' }));
    withdrawEnterprise.mockRejectedValue(new Error('stripe down'));
    expect((await withdraw(req({ reason: 'x' }, 'DELETE'), params)).status).toBe(502);
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'failure', errorMessage: 'Server error' }));
  });
});

describe('launch route', () => {
  it('reading needs billing:read; changing needs billing:plans', async () => {
    const res = await launchGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    // B14: the default is always Free, so neither it nor a count of orgs reading it is offered.
    expect(body).toEqual({ config: { enforce: false }, checklist: expect.any(Array), manualSteps: ['a', 'b'] });
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:billing:read');
    setLaunch.mockResolvedValue({ ok: true, changes: { after: { enforce: true } } });
    expect((await launchPost(req({ enforce: true, reason: 'Launch', confirmManual: true }))).status).toBe(200);
    expect(requireAdmin).toHaveBeenLastCalledWith('system_admin_portal:billing:plans');
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'BILLING_LAUNCH_SWITCH', status: 'success', justification: 'Launch' }));
  });

  it('a refusal comes back with the checklist, audited with what was tried', async () => {
    setLaunch.mockResolvedValue({ ok: false, status: 409, error: 'Not ready', checklist: [{ key: 'webhook', ok: false }] });
    const res = await launchPost(req({ enforce: true, reason: 'Launch' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'Not ready', checklist: [{ key: 'webhook', ok: false }] });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ status: 'failure', changes: { attempted: { enforce: true, confirmManual: false } } }));
  });

  it('a body that is not an object is refused before anything', async () => {
    expect((await launchPost(req([1]))).status).toBe(400);
    expect(setLaunch).not.toHaveBeenCalled();
  });
});
