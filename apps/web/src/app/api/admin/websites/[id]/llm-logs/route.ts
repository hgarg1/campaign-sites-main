import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { canReadLogContent, websiteLlmLogs } from '@/lib/admin-jobs';

export const dynamic = 'force-dynamic';

/**
 * PW-211: GET /api/admin/websites/:id/llm-logs — the site's model calls, newest
 * first. Prompt and response text only for admins with the logs permission;
 * others get the metadata and `redacted: 'permission'`.
 */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:websites:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json(await websiteLlmLogs(params.id, { showContent: await canReadLogContent(auth.userId) }));
  } catch {
    return NextResponse.json({ error: 'Failed to load model calls' }, { status: 500 });
  }
}
