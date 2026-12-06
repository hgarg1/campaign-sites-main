import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { domainConnectStats } from '@/lib/domains/domain-connect-flow';

export const dynamic = 'force-dynamic';

/** PW-313: GET /api/admin/jobs/domain-connect — Domain Connect outcomes per DNS provider, last 90 days. */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:jobs:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json({ sinceDays: 90, providers: await domainConnectStats(90) });
  } catch {
    return NextResponse.json({ error: 'Failed to load Domain Connect stats' }, { status: 500 });
  }
}
