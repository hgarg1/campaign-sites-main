import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { issuePreviewToken, previewUrl } from '@/lib/preview-token';

export const dynamic = 'force-dynamic';

/**
 * PW-109: a short-lived preview link for one release, for any org member who
 * can read the site. The link carries a signed token; the renderer refuses
 * the preview host without one.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { orgId: string; websiteId: string; releaseId: string } },
) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'read' },
  });
  if (!access.ok) return access.response;

  try {
    const release = await prisma.siteRelease.findFirst({
      where: { id: params.releaseId, websiteId: access.website!.id },
      select: { id: true },
    });
    if (!release) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    // live: exempt — it only signs a short-lived preview link; nothing is stored
    const { token, expiresAt } = issuePreviewToken(release.id);
    // ADD-18: ?page=<slug> opens it on that page (an addition's own page); anything else opens the home page.
    const page = new URL(req.url).searchParams.get('page') ?? '';
    return NextResponse.json({ url: previewUrl(release.id, token, page), expiresAt }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Previews are not available right now' }, { status: 503 });
  }
}
