import { NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { stripeClient, stripeWebhookSecret } from '@/lib/billing/stripe';
import { OWNER_ONLY, startCheckout } from '@/lib/billing/checkout';

export const dynamic = 'force-dynamic';

/**
 * BILL-11: POST /api/tenant/:orgId/billing/checkout { plan } → { url, kind }.
 * An OWNER by direct membership (B7); access from an ancestor never counts.
 * `kind: 'portal'` when the org already has a subscription: change it there instead.
 */
export async function POST(req: Request, { params }: { params: { orgId: string } }) {
  // live: exempt — starts a Stripe checkout; the plan changes only when its subscription syncs
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER']);
  if (!access.ok) return access.response.status === 403 ? NextResponse.json({ error: OWNER_ONLY }, { status: 403 }) : access.response;
  const stripe = stripeClient();
  // Without the webhook, renewals, failed payments and cancellations would never arrive.
  if (!stripe || !stripeWebhookSecret()) return NextResponse.json({ error: 'Plans can’t be bought online yet. Contact our team.' }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { plan?: unknown };
  try {
    const user = await prisma.user.findUnique({ where: { id: access.userId }, select: { email: true } });
    const r = await startCheckout(stripe, params.orgId, body.plan, { userId: access.userId, email: user?.email ?? null });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'billing.checkout', extra: { plan: body.plan, kind: r.kind } });
    return NextResponse.json({ url: r.url, kind: r.kind });
  } catch (err) {
    logger.error('Checkout failed', 'billing', err, { orgId: params.orgId });
    return NextResponse.json({ error: 'Checkout didn’t start. Try again.' }, { status: 502 });
  }
}
