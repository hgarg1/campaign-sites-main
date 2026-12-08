import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { listAuditLogs } from '@/lib/admin-logs';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/logs/audit — the admin audit trail (SystemAdminAuditLog), newest first, read-only.
 * Needs system_admin_portal:logs:read. Query: page, pageSize (max 100), from, to, q
 * and the filters lib/admin-logs reads.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:logs:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json(await listAuditLogs(request.nextUrl.searchParams));
  } catch {
    return NextResponse.json({ error: 'Failed to load logs' }, { status: 500 });
  }
}
