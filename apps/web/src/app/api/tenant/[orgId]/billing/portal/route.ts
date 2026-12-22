import { NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { logger } from '@/lib/logger';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { stripeClient } from '@/lib/billing/stripe';
import { openPortal, OWNER_ONLY } from '@/lib/billing/checkout';

export const dynamic = 'force-dynamic';

/**
 * BILL-11: POST /api/tenant/:orgId/billing/portal → { url }: Stripe's portal for the card,
 * invoices, plan changes and cancelling. An OWNER by direct membership (B7).
 */
export async function POST(_req: Request, { params }: { params: { orgId: string } }) {
  // live: exempt — opens Stripe's billing portal; changes made there arrive by webhook
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER']);
  if (!access.ok) return access.response.status === 403 ? NextResponse.json({ error: OWNER_ONLY }, { status: 403 }) : access.response;
  const stripe = stripeClient();
  if (!stripe) return NextResponse.json({ error: 'Online billing isn’t connected yet. Contact our team.' }, { status: 503 });
  try {
    const r = await openPortal(stripe, params.orgId);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'billing.portal' });
    return NextResponse.json({ url: r.url });
  } catch (err) {
    logger.error('Billing portal failed', 'billing', err, { orgId: params.orgId });
    return NextResponse.json({ error: 'The billing portal didn’t open. Try again.' }, { status: 502 });
  }
}
