import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logger } from '@/lib/logger';
import { payerUsage } from '@/lib/billing/overview';

export const dynamic = 'force-dynamic';

/** BILL-17: GET /api/admin/billing/payers/:orgId (billing:read): this month's use by each organization it pays for. */
export async function GET(_req: Request, { params }: { params: { orgId: string } }) {
  const auth = await requireAdmin('system_admin_portal:billing:read');
  if (!auth.ok) return auth.error;
  try {
    const usage = await payerUsage(params.orgId);
    if (!usage) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    return NextResponse.json(usage, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    logger.error('Payer usage failed', 'billing', err, { orgId: params.orgId });
    return NextResponse.json({ error: 'Could not load what it pays for' }, { status: 500 });
  }
}
