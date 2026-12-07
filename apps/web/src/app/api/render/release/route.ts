import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hasRendererAuth, rendererSecret, upgradeStoredSpec } from '@campaignsites/provisioning-core';

export const dynamic = 'force-dynamic';

const RELEASE_ID = /^[a-z0-9]{20,32}$/;

/**
 * GET /api/render/release?id=… (renderer only). Any release by id, for the
 * token-gated preview host (PW-109). The renderer checks the token before it
 * asks; this route only checks that the caller is the renderer.
 */
export async function GET(req: NextRequest) {
  if (!rendererSecret()) return NextResponse.json({ error: 'Renderer access is not configured' }, { status: 503 });
  if (!hasRendererAuth(req.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!RELEASE_ID.test(id)) return NextResponse.json({ error: 'Pass a valid release id' }, { status: 400 });

  try {
    const release = await prisma.siteRelease.findUnique({
      where: { id },
      select: { id: true, websiteId: true, spec: true, createdAt: true, website: { select: { slug: true, testSite: true } } },
    });
    const headers = { 'cache-control': 'no-store' };
    if (!release) return NextResponse.json({ found: false }, { headers });
    return NextResponse.json(
      { found: true, release: { id: release.id, spec: upgradeStoredSpec(release.spec), createdAt: release.createdAt }, slug: release.website.slug, websiteId: release.websiteId, testSite: release.website.testSite },
      { headers },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
