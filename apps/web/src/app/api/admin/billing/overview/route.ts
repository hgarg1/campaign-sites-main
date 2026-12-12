import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logger } from '@/lib/logger';
import { billingOverview } from '@/lib/billing/overview';

export const dynamic = 'force-dynamic';

/** BILL-17: GET /api/admin/billing/overview (billing:read): subscriptions, MRR and what needs attention. */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:billing:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json(await billingOverview(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    logger.error('Billing overview failed', 'billing', err);
    return NextResponse.json({ error: 'Could not load the billing overview' }, { status: 500 });
  }
}
