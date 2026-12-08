import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { auditSummary } from '@/lib/audit-trail';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/logs/audit/summary: totals, activity over time and the filter
 * choices (actions, resource types, people) for the audit trail, under the same
 * filters as /api/admin/logs/audit. Needs system_admin_portal:logs:read.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:logs:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json(await auditSummary(request.nextUrl.searchParams), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Failed to summarize the audit trail' }, { status: 500 });
  }
}
