import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { siteLinks } from '@/lib/admin-site-links';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/websites/:id/links — where the site is live, and which release a
 * preview link would show. Issues no link: that is POST …/preview.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:websites:read');
  if (!auth.ok) return auth.error;
  const links = await siteLinks(params.id);
  if (!links) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  return NextResponse.json(links, { headers: { 'cache-control': 'no-store' } });
}
