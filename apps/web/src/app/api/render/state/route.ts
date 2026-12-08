import { NextRequest, NextResponse } from 'next/server';
import { hasRendererAuth, rendererSecret } from '@campaignsites/provisioning-core';
import { HOST, SLUG } from '@/lib/render-sites';
import { siteState } from '@/lib/site-state';

export const dynamic = 'force-dynamic';

/**
 * SEO-42: GET /api/render/state?slug=… or ?host=… (renderer only). What the
 * address should answer before any cached page: live, 503, 404, 410 or a
 * redirect (lib/site-state.ts). Small and cheap: the renderer's proxy asks it
 * at most once a minute per host per instance.
 */
export async function GET(req: NextRequest) {
  if (!rendererSecret()) return NextResponse.json({ error: 'Renderer access is not configured' }, { status: 503 });
  if (!hasRendererAuth(req.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const slug = req.nextUrl.searchParams.get('slug')?.toLowerCase() ?? null;
  const host = req.nextUrl.searchParams.get('host')?.toLowerCase() ?? null;
  if ((slug === null) === (host === null) || (slug !== null && !SLUG.test(slug)) || (host !== null && !HOST.test(host))) {
    return NextResponse.json({ error: 'Pass exactly one valid slug or host' }, { status: 400 });
  }
  try {
    return NextResponse.json(await siteState(slug !== null ? { slug } : { host: host! }), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
