import { NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { billingSummary } from '@/lib/billing/summary';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/**
 * BILL-13: GET /api/tenant/:orgId/billing — the billing page's data. Any member; the account
 * and invoices only for an OWNER or ADMIN of an org that pays for itself (B7).
 */
export async function GET(_req: Request, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId);
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await billingSummary(params.orgId, access.role), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    logger.error('Billing summary failed', 'billing', err, { orgId: params.orgId });
    return NextResponse.json({ error: 'Could not load billing' }, { status: 500 });
  }
}
