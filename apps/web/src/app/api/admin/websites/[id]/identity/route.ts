import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { getIdentity, setIdentity } from '@/lib/site-identity';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/** SEO-47: GET /api/admin/websites/:id/identity — whether staff confirmed the candidate. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:websites:read');
  if (!auth.ok) return auth.error;
  const state = await getIdentity(params.id);
  if (!state) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  return NextResponse.json(state);
}

/** PATCH { confirmed: boolean, evidence } — evidence (a filing id, who was called) is required and audited. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:websites:write');
  if (!auth.ok) return auth.error;
  const body = (await req.json().catch(() => null)) as { confirmed?: unknown; evidence?: unknown } | null;
  if (typeof body?.confirmed !== 'boolean') return NextResponse.json({ error: 'confirmed must be true or false' }, { status: 400 });
  const evidence = typeof body.evidence === 'string' ? body.evidence.trim().slice(0, 500) : '';
  if (evidence.length < 5) return NextResponse.json({ error: 'Say how the candidate was confirmed (a filing, a call)' }, { status: 400 });
  const result = await setIdentity(params.id, body.confirmed, { userId: auth.userId, evidence });
  if (!result) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  if (result.changed) publishSoon(topics.site(params.id).all, topics.admin.websites);
  return NextResponse.json(result);
}
