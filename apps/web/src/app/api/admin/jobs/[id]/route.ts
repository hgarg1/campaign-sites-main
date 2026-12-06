import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { canReadLogContent, jobDetail } from '@/lib/admin-jobs';

export const dynamic = 'force-dynamic';

/**
 * PW-211: GET /api/admin/jobs/:id — the stage row, the rest of its run, and its
 * model calls. Prompt and response text only with the logs permission.
 */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:jobs:read');
  if (!auth.ok) return auth.error;
  try {
    const job = await jobDetail(params.id, { showContent: await canReadLogContent(auth.userId) });
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    return NextResponse.json(job);
  } catch {
    return NextResponse.json({ error: 'Failed to load the job' }, { status: 500 });
  }
}
