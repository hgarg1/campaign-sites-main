import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { auditEntry } from '@/lib/audit-trail';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/logs/audit/[id]: one audit entry, with the other entries for
 * the same resource and the same person's actions around it.
 * Needs system_admin_portal:logs:read.
 */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:logs:read');
  if (!auth.ok) return auth.error;
  try {
    const found = await auditEntry(params.id);
    if (!found) return NextResponse.json({ error: 'No such audit entry' }, { status: 404 });
    return NextResponse.json(found, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Failed to load the audit entry' }, { status: 500 });
  }
}
