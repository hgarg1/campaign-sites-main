import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { queueStatus } from '@/lib/admin-jobs';

export const dynamic = 'force-dynamic';

/** PW-211: GET /api/admin/jobs/queue-status — current queue and today's (UTC) outcomes. */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:jobs:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json(await queueStatus());
  } catch {
    return NextResponse.json({ error: 'Failed to load the queue status' }, { status: 500 });
  }
}
