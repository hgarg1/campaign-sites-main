import { NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { billingStanding } from '@/lib/billing/summary';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/** BILL-14: GET /api/tenant/:orgId/billing/standing — the tenant-wide billing banner. Any member. */
export async function GET(_req: Request, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId);
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await billingStanding(params.orgId, access.role), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    logger.error('Billing standing failed', 'billing', err, { orgId: params.orgId });
    return NextResponse.json({ error: 'Could not load billing standing' }, { status: 500 });
  }
}
