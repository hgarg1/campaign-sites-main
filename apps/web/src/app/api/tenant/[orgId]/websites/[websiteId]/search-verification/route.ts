import { NextRequest, NextResponse } from 'next/server';
import { revalidateSite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { parseVerification } from '@/lib/search-verification';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/** SEO-15: GET the site's search verification codes. */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  const site = await prisma.website.findUnique({ where: { id: access.website!.id }, select: { googleVerification: true, bingVerification: true } });
  return NextResponse.json({ google: site?.googleVerification ?? null, bing: site?.bingVerification ?? null });
}

/** PUT { google, bing }: a code, a pasted meta tag, or empty to remove. The live site shows it at once. */
export async function PUT(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } });
  if (!access.ok) return access.response;
  const body = (await req.json().catch(() => null)) as { google?: unknown; bing?: unknown } | null;
  const google = parseVerification(body?.google);
  const bing = parseVerification(body?.bing);
  if (google === undefined || bing === undefined) {
    return NextResponse.json({ error: 'Paste the verification code, or the whole meta tag, from Search Console or Bing Webmaster Tools.' }, { status: 422 });
  }
  try {
    const site = await prisma.website.update({
      where: { id: access.website!.id },
      data: { googleVerification: google, bingVerification: bing },
      select: { slug: true, liveReleaseId: true, domains: { select: { hostname: true } } },
    });
    if (site.liveReleaseId) await revalidateSite({ slug: site.slug, hostnames: site.domains.map((d) => d.hostname) }, { immediate: true });
    publishSoon(topics.site(access.website!.id).domains);
    return NextResponse.json({ google, bing });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
