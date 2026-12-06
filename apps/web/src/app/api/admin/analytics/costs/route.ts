import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { costBreakdown, type CostPeriod } from '@/lib/admin-jobs';

export const dynamic = 'force-dynamic';

const PERIODS: CostPeriod[] = ['day', 'week', 'month', 'year'];

/** PW-211: GET /api/admin/analytics/costs?period=month — recorded model spend; infrastructure is not measured (null). */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:analytics:read');
  if (!auth.ok) return auth.error;
  const asked = request.nextUrl.searchParams.get('period') ?? 'month';
  const period = (PERIODS as string[]).includes(asked) ? (asked as CostPeriod) : 'month';
  try {
    return NextResponse.json(await costBreakdown(period));
  } catch {
    return NextResponse.json({ error: 'Failed to load cost analytics' }, { status: 500 });
  }
}
