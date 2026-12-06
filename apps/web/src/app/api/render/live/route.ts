import { NextRequest, NextResponse } from 'next/server';
import { hasRendererAuth, rendererSecret, upgradeStoredSpec } from '@campaignsites/provisioning-core';
import { isLiveFeed, specReadsFeed, type SiteSpec } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { loadLiveFeed } from '@/lib/live-feeds';
import { findLiveSite, RELEASE_ID, SLUG } from '@/lib/render-sites';

export const dynamic = 'force-dynamic';

/**
 * GET /api/render/live?feed=…&slug=… | &release=… (renderer only). PW-218:
 * the data a live section shows, for one site and one feed. The renderer
 * caches the answer under `live:<websiteId>:<feed>`, which staff actions drop.
 *
 *   - slug: the site's live release, in normal mode, must read the feed.
 *   - release: a release by id (the token-gated preview host), which must
 *     read the feed; the data is still that site's real data.
 *
 * Anything else is a 404, so a feed is never readable for a site that has not
 * published the section that shows it.
 */
export async function GET(req: NextRequest) {
  if (!rendererSecret()) return NextResponse.json({ error: 'Renderer access is not configured' }, { status: 503 });
  if (!hasRendererAuth(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const feed = sp.get('feed') ?? '';
  const slug = sp.get('slug')?.toLowerCase() ?? '';
  const releaseId = sp.get('release') ?? '';
  if (!isLiveFeed(feed)) return NextResponse.json({ error: 'Unknown feed' }, { status: 404 });
  if (!slug === !releaseId || (slug && !SLUG.test(slug)) || (releaseId && !RELEASE_ID.test(releaseId))) {
    return NextResponse.json({ error: 'Pass exactly one valid slug or release' }, { status: 400 });
  }

  try {
    let websiteId: string | null = null;
    if (slug) {
      const site = await findLiveSite({ slug });
      if (site && specReadsFeed(site.release.spec, feed)) websiteId = site.id;
    } else {
      const release = await prisma.siteRelease.findUnique({ where: { id: releaseId }, select: { websiteId: true, spec: true } });
      if (release && specReadsFeed(upgradeStoredSpec(release.spec) as unknown as SiteSpec, feed)) websiteId = release.websiteId;
    }
    if (!websiteId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const data = await loadLiveFeed(feed, websiteId);
    return NextResponse.json({ websiteId, feed, data }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    logger.error('Live feed failed', 'render', error, { feed });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
