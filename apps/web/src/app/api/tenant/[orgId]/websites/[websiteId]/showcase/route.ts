import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { revalidateSite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/**
 * SEO-27: the campaign's two choices about being shown as our work. Both are
 * off until the campaign turns them on.
 *
 * - `gallery`: list the site in the examples gallery on campaign-sites.com.
 *   Who agreed and when is kept; turning it off clears both.
 * - `credit`: a plain "Site by CampaignSites" link in the site's footer. It is
 *   not paid for, so it is not nofollow. A test site never shows it.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  const w = access.website!;
  return NextResponse.json({ gallery: w.showcaseConsentAt !== null, credit: w.footerCredit, testSite: w.testSite });
}

/** PUT { gallery: boolean, credit: boolean }. */
export async function PUT(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } });
  if (!access.ok) return access.response;
  const body = (await req.json().catch(() => null)) as { gallery?: unknown; credit?: unknown } | null;
  if (typeof body?.gallery !== 'boolean' || typeof body?.credit !== 'boolean') {
    return NextResponse.json({ error: 'Send gallery and credit, each true or false.' }, { status: 422 });
  }
  const w = access.website!;
  if (w.testSite && (body.gallery || body.credit)) {
    return NextResponse.json({ error: 'A test site is not shown as an example.' }, { status: 409 });
  }
  const gallery = body.gallery;
  const credit = body.credit;
  try {
    const site = await prisma.website.update({
      where: { id: w.id },
      data: {
        // Keep the first consent's date and author while it stands.
        ...(gallery ? (w.showcaseConsentAt ? {} : { showcaseConsentAt: new Date(), showcaseConsentBy: access.userId }) : { showcaseConsentAt: null, showcaseConsentBy: null }),
        footerCredit: credit,
      },
      select: { slug: true, liveReleaseId: true, domains: { select: { hostname: true } } },
    });
    if (credit !== w.footerCredit && site.liveReleaseId) {
      await revalidateSite({ slug: site.slug, hostnames: site.domains.map((d) => d.hostname) }, { immediate: true });
    }
    if (gallery !== (w.showcaseConsentAt !== null)) {
      revalidatePath('/examples');
      revalidatePath('/sitemap.xml');
    }
    publishSoon(topics.site(w.id).showcase);
    return NextResponse.json({ gallery, credit, testSite: w.testSite });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
