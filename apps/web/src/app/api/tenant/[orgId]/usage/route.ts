import { NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { usageReport } from '@/lib/usage';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/** PW-408: GET /api/tenant/:orgId/usage — this month (live) and past months (rollups). Any member. */
export async function GET(_req: Request, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId);
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await usageReport(params.orgId));
  } catch (err) {
    logger.error('Usage report failed', 'usage', err, { orgId: params.orgId });
    return NextResponse.json({ error: 'Could not load usage' }, { status: 500 });
  }
}
