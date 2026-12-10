import { NextRequest, NextResponse } from 'next/server';
import { hasRendererAuth, rendererSecret } from '@campaignsites/provisioning-core';
import { assetRefs } from '@campaignsites/site-spec';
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
type Scope = { websiteId: string; releaseId: string | null };

async function scopedWebsite(params: URLSearchParams): Promise<Scope | null> {
  const slug = params.get('slug')?.toLowerCase() ?? null;
  const host = params.get('host')?.toLowerCase() ?? null;
  const release = params.get('release') ?? null;
  if ([slug, host, release].filter((v) => v !== null).length !== 1) return null;
  if (slug !== null) {
    if (!SLUG.test(slug)) return null;
    const site = await prisma.website.findUnique({ where: { slug }, select: { id: true, mode: true, liveReleaseId: true } });
    return site && SERVED_MODES.has(site.mode) ? { websiteId: site.id, releaseId: site.liveReleaseId } : null;
  }
  if (host !== null) {
    if (!HOST.test(host)) return null;
    const domain = await prisma.siteDomain.findUnique({ where: { hostname: host }, select: { websiteId: true, status: true, misconfiguredAt: true } });
    if (!domain || !serves(domain)) return null;
    const site = await prisma.website.findUnique({ where: { id: domain.websiteId }, select: { mode: true, liveReleaseId: true } });
    return site && SERVED_MODES.has(site.mode) ? { websiteId: domain.websiteId, releaseId: site.liveReleaseId } : null;
  }
  if (!RELEASE.test(release!)) return null;
  const row = await prisma.siteRelease.findUnique({ where: { id: release! }, select: { websiteId: true } });
  return row ? { websiteId: row.websiteId, releaseId: release! } : null;
}

/**
 * ADD-7: an upload held for a site addition is shown only where the release
 * being served uses it: the preview that proposes it, or the live site once
 * it is approved. Until then it is not public, whatever its id.
 */
function releaseUses(releaseId: string | null) {
  return async (assetId: string) => {
    if (!releaseId) return false;
    const release = await prisma.siteRelease.findUnique({ where: { id: releaseId }, select: { spec: true } });
    return !!release && assetRefs(release.spec).some((r) => r.id === assetId);
  };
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
    const scope = await scopedWebsite(req.nextUrl.searchParams);
    if (!scope) return new Response('Not found', { status: 404 });
    return await derivativeResponse(params.path, scope.websiteId, 'public', releaseUses(scope.releaseId));
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
