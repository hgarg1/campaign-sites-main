import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { llmCosts } from '@/lib/admin-jobs';

export const dynamic = 'force-dynamic';

/** PW-211: GET /api/admin/llm/costs — model spend per calendar period (UTC), from LLMLog. */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:analytics:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json(await llmCosts());
  } catch {
    return NextResponse.json({ error: 'Failed to load model costs' }, { status: 500 });
  }
}
