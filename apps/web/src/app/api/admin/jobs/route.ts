import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { listJobs } from '@/lib/admin-jobs';

export const dynamic = 'force-dynamic';

/** PW-211: GET /api/admin/jobs?status=&websiteId=&page=&pageSize= — stage rows, newest first. `status=active` is pending and running. */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:jobs:read');
  if (!auth.ok) return auth.error;
  const q = request.nextUrl.searchParams;
  const page = Math.max(parseInt(q.get('page') || '1', 10) || 1, 1);
  const pageSize = Math.max(parseInt(q.get('pageSize') || '20', 10) || 20, 1);
  try {
    return NextResponse.json(await listJobs({ status: q.get('status'), websiteId: q.get('websiteId') }, page, pageSize));
  } catch {
    return NextResponse.json({ error: 'Failed to load jobs' }, { status: 500 });
  }
}
