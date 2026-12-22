import { NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { logger } from '@/lib/logger';
import { stripeClient } from '@/lib/billing/stripe';
import { sessionSubscription } from '@/lib/billing/checkout';
import { syncSubscription } from '@/lib/billing/stripe-sync';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * BILL-11: POST /api/tenant/:orgId/billing/checkout/sync { sessionId } → { synced }.
 * The success page calls it so the new plan shows before the webhook lands. The session must
 * be this org's; its subscription is re-read from Stripe and applied by the webhook's rules.
 * OWNER or ADMIN by direct membership.
 */
export async function POST(req: Request, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;
  const stripe = stripeClient();
  if (!stripe) return NextResponse.json({ error: 'Online billing isn’t connected yet. Contact our team.' }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { sessionId?: unknown };
  try {
    const found = await sessionSubscription(stripe, params.orgId, body.sessionId);
    if (!found.ok) return NextResponse.json({ error: found.error }, { status: found.status });
    if (!found.subscriptionId) return NextResponse.json({ synced: false });
    const outcome = await syncSubscription(stripe, found.subscriptionId);
    if (outcome === 'applied') publishSoon(topics.org(params.orgId).billing, topics.org(params.orgId).usage, topics.admin.billing);
    return NextResponse.json({ synced: outcome === 'applied' });
  } catch (err) {
    logger.error('Checkout sync failed', 'billing', err, { orgId: params.orgId });
    return NextResponse.json({ error: 'Could not check the payment yet. It will show shortly.' }, { status: 502 });
  }
}
