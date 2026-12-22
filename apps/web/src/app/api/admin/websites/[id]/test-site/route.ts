import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { getTestSite, setTestSite } from '@/lib/test-sites';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/** PW-415: GET /api/admin/websites/:id/test-site — whether the site is marked as a test site. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:websites:read');
  if (!auth.ok) return auth.error;
  const state = await getTestSite(params.id);
  if (!state) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  return NextResponse.json(state);
}

/** PATCH { testSite: boolean, justification? } — mark or unmark it. Audited; a live site's cache is purged. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:websites:write');
  if (!auth.ok) return auth.error;
  const body = (await req.json().catch(() => null)) as { testSite?: unknown; justification?: unknown } | null;
  if (typeof body?.testSite !== 'boolean') return NextResponse.json({ error: 'testSite must be true or false' }, { status: 400 });
  const justification = typeof body.justification === 'string' ? body.justification.slice(0, 500) : undefined;
  const result = await setTestSite(params.id, body.testSite, { userId: auth.userId, justification });
  if (!result) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  if (result.changed) publishSoon(topics.site(params.id).all, topics.admin.websites);
  return NextResponse.json(result);
}
