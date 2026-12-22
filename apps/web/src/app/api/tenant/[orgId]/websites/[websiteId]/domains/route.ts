import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { attachDomain, listDomains } from '@/lib/domains/site-domains';
import { startDomainVerification } from '@/lib/domains/verify-start';
import { refusalResponse } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/** PW-303: the site's custom domains, with the records each needs and what to do next. */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string; websiteId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    return NextResponse.json({ domains: await listDomains(access.website!.id) });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * POST { hostname } connects a domain: janesmith.com (with www), www.janesmith.com
 * (www as the main address) or vote.janesmith.com. Changing where a site is
 * served is a publishing decision, so it needs websites:publish.
 */
export async function POST(req: NextRequest, { params }: { params: { orgId: string; websiteId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } });
  if (!access.ok) return access.response;
  const body = (await req.json().catch(() => null)) as { hostname?: unknown } | null;
  if (!body || typeof body.hostname !== 'string' || body.hostname.length > 300) {
    return NextResponse.json({ error: 'Body must be { "hostname": "janesmith.com" }' }, { status: 400 });
  }
  try {
    const result = await attachDomain(access.website!, body.hostname);
    if (!result.ok) return result.billing ? refusalResponse(result.billing) : NextResponse.json({ error: result.error }, { status: result.status });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.domain.add', extra: { websiteId: access.website!.id, hostname: body.hostname } });
    // PW-304: start checking right away, so the domain goes live soon after the records are added.
    for (const d of result.value) if (d.status === 'AWAITING_DNS') await startDomainVerification(d.id);
    publishSoon(topics.site(access.website!.id).domains);
    return NextResponse.json({ domains: await listDomains(access.website!.id) }, { status: result.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
