import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { isMonth, monthOf, monthRollups, rollupMonth } from '@/lib/usage';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/** PW-408: GET /api/admin/usage?month=YYYY-MM — every org's rollup for a month. */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:analytics:read');
  if (!auth.ok) return auth.error;
  const month = request.nextUrl.searchParams.get('month') ?? monthOf(new Date());
  if (!isMonth(month)) return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
  return NextResponse.json({ month, data: await monthRollups(month) });
}

/** POST /api/admin/usage { month, organizationId? } — recompute a month's rollups from the raw rows. */
export async function POST(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:jobs:write');
  if (!auth.ok) return auth.error;
  const body = (await request.json().catch(() => null)) as { month?: unknown; organizationId?: unknown } | null;
  const month = body?.month;
  if (!isMonth(month)) return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
  if (month > monthOf(new Date())) return NextResponse.json({ error: 'month is in the future' }, { status: 400 });
  const orgId = typeof body?.organizationId === 'string' ? body.organizationId : undefined;
  const result = await rollupMonth(month, orgId ? { orgIds: [orgId] } : {});
  await logSystemAdminAction({
    action: 'USAGE_RECOMPUTED',
    resourceType: 'UsageRollup',
    resourceId: orgId ? `${orgId}:${month}` : month,
    resourceName: month,
    performedBy: auth.userId,
    status: 'success',
  });
  // A whole month's recompute reaches each org's usage screens at their next poll.
  publishSoon(topics.admin.analytics, ...(orgId ? [topics.org(orgId).usage] : []));
  return NextResponse.json(result);
}
