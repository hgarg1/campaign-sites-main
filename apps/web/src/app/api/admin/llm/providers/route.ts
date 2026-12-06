import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { providerStats } from '@/lib/admin-jobs';

export const dynamic = 'force-dynamic';

/** PW-211: GET /api/admin/llm/providers?days=30 — model calls per provider and model, from LLMLog. */
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:analytics:read');
  if (!auth.ok) return auth.error;
  const days = Math.min(Math.max(parseInt(request.nextUrl.searchParams.get('days') || '30', 10) || 30, 1), 365);
  try {
    return NextResponse.json(await providerStats(days));
  } catch {
    return NextResponse.json({ error: 'Failed to load provider statistics' }, { status: 500 });
  }
}
