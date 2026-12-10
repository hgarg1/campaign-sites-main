import { NextRequest, NextResponse } from 'next/server';
import { hasRendererAuth, rendererSecret } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { serves } from '@/lib/domains/serving';
import { derivativeResponse } from '@/lib/site-media';

export const dynamic = 'force-dynamic';

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const RELEASE = /^[a-z0-9]{20,32}$/;
/** The modes whose pages are served (render/site): a suspended or taken-down site's images are not either. */
const SERVED_MODES = new Set(['NORMAL', 'ARCHIVED']);

/**
 * The website whose images this request may read (ADD-2), from exactly one of
 * `slug` (a platform subdomain), `host` (a custom domain that serves) or
 * `release` (a release preview). Null when none, or more than one, resolves.
 */
async function scopedWebsiteId(params: URLSearchParams): Promise<string | null> {
  const slug = params.get('slug')?.toLowerCase() ?? null;
  const host = params.get('host')?.toLowerCase() ?? null;
  const release = params.get('release') ?? null;
  if ([slug, host, release].filter((v) => v !== null).length !== 1) return null;
  if (slug !== null) {
    if (!SLUG.test(slug)) return null;
    const site = await prisma.website.findUnique({ where: { slug }, select: { id: true, mode: true } });
    return site && SERVED_MODES.has(site.mode) ? site.id : null;
  }
  if (host !== null) {
    if (!HOST.test(host)) return null;
    const domain = await prisma.siteDomain.findUnique({ where: { hostname: host }, select: { websiteId: true, status: true, misconfiguredAt: true } });
    if (!domain || !serves(domain)) return null;
    const site = await prisma.website.findUnique({ where: { id: domain.websiteId }, select: { mode: true } });
    return site && SERVED_MODES.has(site.mode) ? domain.websiteId : null;
  }
  if (!RELEASE.test(release!)) return null;
  return (await prisma.siteRelease.findUnique({ where: { id: release! }, select: { websiteId: true } }))?.websiteId ?? null;
}

/**
 * GET /api/render/media/<id>/<ratio>/<fx>-<fy>/<w>.<fmt>?slug=|host=|release=
 * (renderer only; PW-114). ADD-2: the asset must belong to the site the
 * request's host serves, so one campaign's site cannot show another's images.
 */
export async function GET(req: NextRequest, { params }: { params: { path: string[] } }) {
  if (!rendererSecret()) return NextResponse.json({ error: 'Renderer access is not configured' }, { status: 503 });
  if (!hasRendererAuth(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const websiteId = await scopedWebsiteId(req.nextUrl.searchParams);
    if (!websiteId) return new Response('Not found', { status: 404 });
    return await derivativeResponse(params.path, websiteId, 'public');
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
