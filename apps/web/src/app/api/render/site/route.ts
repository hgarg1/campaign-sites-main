import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hasRendererAuth, rendererSecret, upgradeStoredSpec } from '@campaignsites/provisioning-core';
import { redirectsFor } from '@/lib/page-redirects';
import { serves, servingWhere } from '@/lib/domains/serving';

export const dynamic = 'force-dynamic';

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * GET /api/render/site?slug=… or ?host=… (renderer only; see lib/renderer.ts).
 *
 * Always 200 with `found`, so the renderer can cache "no such site" under the
 * same tag and drop it when the site goes live. Only the live release of a site
 * in NORMAL or ARCHIVED mode is returned (SEO-8: an ended campaign stays
 * readable; the renderer takes out what asks visitors to act); other modes
 * return the mode without content.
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
    let websiteId: string | null = null;
    if (slug) {
      websiteId = (await prisma.website.findUnique({ where: { slug }, select: { id: true } }))?.id ?? null;
    } else {
      const domain = await prisma.siteDomain.findUnique({ where: { hostname: host! }, select: { websiteId: true, status: true, misconfiguredAt: true } });
      websiteId = domain && serves(domain) ? domain.websiteId : null;
    }

    const website = websiteId
      ? await prisma.website.findUnique({
          where: { id: websiteId },
          select: {
            id: true,
            slug: true,
            mode: true,
            testSite: true,
            identityConfirmedAt: true,
            googleVerification: true,
            bingVerification: true,
            footerCredit: true,
            liveRelease: { select: { id: true, spec: true, createdAt: true } },
            domains: { where: servingWhere(), select: { hostname: true, isPrimary: true } },
          },
        })
      : null;

    if (!website || !website.liveRelease) {
      return NextResponse.json({ found: false }, { headers: { 'cache-control': 'no-store' } });
    }

    const primary = website.domains.find((d) => d.isPrimary)?.hostname ?? null;
    const served = website.mode === 'NORMAL' || website.mode === 'ARCHIVED';
    return NextResponse.json(
      {
        found: true,
        websiteId: website.id,
        slug: website.slug,
        mode: website.mode,
        // PW-415: the renderer marks every page of a test site and keeps it out of search.
        testSite: website.testSite,
        // SEO-47: noindex and no sitemap until staff confirm the candidate.
        identityPending: !website.testSite && website.identityConfirmedAt === null,
        // SEO-15: the campaign's own Search Console and Bing verification codes.
        verification: { google: website.googleVerification, bing: website.bingVerification },
        // SEO-27: the campaign's choice of a "Site by CampaignSites" footer link; never on a test site.
        footerCredit: website.footerCredit && !website.testSite,
        primaryHost: primary,
        hostnames: website.domains.map((d) => d.hostname),
        release: served ? { ...website.liveRelease, spec: upgradeStoredSpec(website.liveRelease.spec) } : null,
        // SEO-44: renamed pages; the renderer uses them only for addresses that are not pages.
        redirects: served ? await redirectsFor(website.id) : {},
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
