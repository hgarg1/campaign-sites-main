import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { logger } from '@/lib/logger';
import { text } from '@/lib/billing/admin';
import { offerEnterprise, withdrawEnterprise } from '@/lib/billing/enterprise';
import { stripeClient, stripeWebhookSecret } from '@/lib/billing/stripe';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const NOT_CONNECTED = 'This deployment isn’t connected to Stripe (or its webhook secret isn’t set), so an Enterprise price can’t be set here.';

/**
 * BILL-18: the organization's own Enterprise price, paid by an owner through Checkout
 * (billing:write, audited; lib/billing/enterprise).
 *   POST   { amountUsd, interval: 'month' | 'year', reason }  sets it (replacing any earlier one)
 *   DELETE { reason }                                        withdraws it
 */
async function handle(req: NextRequest, orgId: string, kind: 'offer' | 'withdraw', auth: { userId: string }) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const reason = text(body.reason, 500);
  const audit = (status: 'success' | 'failure', changes: Record<string, unknown>, errorMessage?: string) =>
    logSystemAdminAction({
      action: kind === 'offer' ? 'BILLING_ENTERPRISE_PRICE' : 'BILLING_ENTERPRISE_WITHDRAW',
      resourceType: 'BillingAccount',
      resourceId: orgId,
      changes,
      justification: reason ?? undefined,
      performedBy: auth.userId,
      status,
      errorMessage,
    });
  const attempted = { amountUsd: typeof body.amountUsd === 'number' ? body.amountUsd : null, interval: typeof body.interval === 'string' ? body.interval.slice(0, 10) : null };
  if (!reason) {
    await audit('failure', { attempted }, 'A reason is required');
    return NextResponse.json({ error: 'A reason is required' }, { status: 400 });
  }
  const stripe = stripeClient();
  // Without the webhook, the payment would never reach the organization's plan.
  if (!stripe || !stripeWebhookSecret()) return NextResponse.json({ error: NOT_CONNECTED }, { status: 503 });
  try {
    const r = kind === 'offer' ? await offerEnterprise(stripe, orgId, body) : await withdrawEnterprise(stripe, orgId);
    if (!r.ok) {
      await audit('failure', { attempted }, r.error);
      return NextResponse.json({ error: r.error }, { status: r.status });
    }
    await audit('success', { ...r.changes, reason });
    publishSoon(topics.org(orgId).billing, topics.admin.billing);
    return NextResponse.json({ ok: true, changes: r.changes });
  } catch (err) {
    logger.error('Enterprise price change failed', 'billing', err, { orgId, kind });
    await audit('failure', { attempted }, 'Server error');
    return NextResponse.json({ error: 'Stripe didn’t accept the change. Try again.' }, { status: 502 });
  }
}

export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdmin('system_admin_portal:billing:write');
  if (!auth.ok) return auth.error;
  // live: published by handle
  return handle(req, params.orgId, 'offer', auth);
}

export async function DELETE(req: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdmin('system_admin_portal:billing:write');
  if (!auth.ok) return auth.error;
  // live: published by handle
  return handle(req, params.orgId, 'withdraw', auth);
}
