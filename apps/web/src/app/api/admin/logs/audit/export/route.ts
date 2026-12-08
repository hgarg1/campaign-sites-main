import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { auditCsv } from '@/lib/audit-trail';

export const dynamic = 'force-dynamic';

const FILTERS = ['q', 'kind', 'action', 'resourceType', 'resourceId', 'performedBy', 'status', 'from', 'to'];

/**
 * GET /api/admin/logs/audit/export: the audit entries the filters select, as
 * CSV (newest first, at most 5,000). Needs system_admin_portal:logs:read, and
 * is itself audited, with the filters used.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:logs:read');
  if (!auth.ok) return auth.error;
  const params = request.nextUrl.searchParams;
  try {
    const { csv, rows, capped } = await auditCsv(params);
    const filters = Object.fromEntries(FILTERS.flatMap((k) => (params.get(k) ? [[k, params.get(k)]] : [])));
    await logSystemAdminAction({
      action: 'AUDIT_LOG_EXPORTED',
      resourceType: 'AuditLog',
      resourceId: 'system_admin_audit_logs',
      resourceName: 'Admin audit trail',
      changes: { filters, rows, capped },
      performedBy: auth.userId,
      status: 'success',
    });
    const stamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="audit-trail-${stamp}.csv"`,
        'cache-control': 'no-store',
        'x-export-rows': String(rows),
        'x-export-capped': String(capped),
      },
    });
  } catch {
    return NextResponse.json({ error: 'Failed to export the audit trail' }, { status: 500 });
  }
}
