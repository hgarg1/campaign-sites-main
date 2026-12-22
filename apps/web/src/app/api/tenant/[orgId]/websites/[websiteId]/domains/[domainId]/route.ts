import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { listDomains, removeDomain } from '@/lib/domains/site-domains';
import { makePrimary, serves } from '@/lib/domains/serving';
import { prisma } from '@/lib/database';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * PW-303: DELETE detaches the domain (with its www half, for an apex) and
 * answers with the records the tenant should now delete. 202 when the
 * hosting provider could not be reached: the domain stays REMOVING, is no
 * longer served, and the sweep finishes it.
 *
 * SEO-45: a domain that serves is held instead (RETIRED): it redirects to the
 * site's main address for 180 days, and `held` names it. DELETE ?release=1
 * detaches at once, a held domain included.
 */
/**
 * SEO-45: PATCH { primary: true } makes a working domain the site's main
 * address. Every other address of the site then redirects to it.
 */
export async function PATCH(req: NextRequest, { params }: { params: { orgId: string; websiteId: string; domainId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } });
  if (!access.ok) return access.response;
  const body = (await req.json().catch(() => null)) as { primary?: unknown } | null;
  if (body?.primary !== true) return NextResponse.json({ error: 'Send { "primary": true }' }, { status: 400 });
  try {
    const websiteId = access.website!.id;
    const domain = await prisma.siteDomain.findFirst({ where: { websiteId: access.website!.id, id: params.domainId }, select: { id: true, hostname: true, status: true, misconfiguredAt: true, isPrimary: true } });
    if (!domain) return NextResponse.json({ error: 'Domain not found' }, { status: 404 });
    if (!serves(domain)) return NextResponse.json({ error: 'Only a working domain can be the main address.' }, { status: 409 });
    if (!domain.isPrimary) {
      await makePrimary(websiteId, domain.id);
      await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.domain.primary', extra: { websiteId, hostname: domain.hostname } });
      publishSoon(topics.site(websiteId).domains);
    }
    return NextResponse.json(await listDomains(websiteId));
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: { orgId: string; websiteId: string; domainId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } });
  if (!access.ok) return access.response;
  try {
    const release = req.nextUrl.searchParams.get('release') === '1';
    const result = await removeDomain(access.website!, params.domainId, { hold: !release });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: access.userId,
      action: result.value.held.length ? 'website.domain.retire' : 'website.domain.remove',
      extra: { websiteId: access.website!.id, hostnames: [...result.value.removed, ...result.value.pending, ...result.value.held], release },
    });
    publishSoon(topics.site(access.website!.id).domains);
    return NextResponse.json(result.value, { status: result.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
