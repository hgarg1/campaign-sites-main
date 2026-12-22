import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { listDomains } from '@/lib/domains/site-domains';
import { startDomainVerification } from '@/lib/domains/verify-start';

export const dynamic = 'force-dynamic';

/** A check that started this recently is still running: another click does not start a second. */
const DEBOUNCE_MS = 30_000;

/**
 * PW-304: "Check again" (and, in PW-313, the return from Domain Connect).
 * Starts the verification run; it activates nothing itself.
 */
export async function POST(_req: NextRequest, { params }: { params: { orgId: string; websiteId: string; domainId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;
  try {
    const domain = await prisma.siteDomain.findFirst({
      where: { id: params.domainId, websiteId: access.website!.id },
      select: { status: true, updatedAt: true },
    });
    if (!domain) return NextResponse.json({ error: 'Domain not found' }, { status: 404 });
    if (!['AWAITING_DNS', 'VERIFYING', 'MISCONFIGURED'].includes(domain.status)) {
      return NextResponse.json({ error: `A ${domain.status.toLowerCase().replace('_', ' ')} domain has nothing to check.` }, { status: 409 });
    }
    // live: exempt — it only starts the verification workflow, which changes the domain's status itself (PUSH-7)
    const recent = domain.status === 'VERIFYING' && Date.now() - domain.updatedAt.getTime() < DEBOUNCE_MS;
    const started = recent ? true : await startDomainVerification(params.domainId);
    if (!started) return NextResponse.json({ error: 'The check could not be started. Try again in a moment.' }, { status: 503 });
    return NextResponse.json({ checking: true, domains: await listDomains(access.website!.id) }, { status: 202 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
