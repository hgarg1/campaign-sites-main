import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { handleCallback } from '@/lib/domains/domain-connect-flow';
import { startDomainVerification } from '@/lib/domains/verify-start';

export const dynamic = 'force-dynamic';

/**
 * PW-313: the return from a DNS provider's Domain Connect screen, posted by
 * /domains/connect/callback. It changes no domain's status: at most it starts
 * the verification poll for a domain the signed-in user may edit. Activation
 * comes only from DNS and Vercel (PW-304).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { domainId?: unknown; error?: unknown; errorDescription?: unknown; state?: unknown } | null;
  const str = (v: unknown) => (typeof v === 'string' && v.length <= 2000 ? v : null);
  const domainId = str(body?.domainId);
  if (!domainId) return NextResponse.json({ error: 'domainId is required' }, { status: 400 });

  const domain = await prisma.siteDomain.findUnique({ where: { id: domainId }, select: { websiteId: true, website: { select: { organizationId: true } } } });
  if (!domain) return NextResponse.json({ error: 'Domain not found' }, { status: 404 });
  const access = await authorizeWebsiteRequest({
    orgId: domain.website.organizationId,
    websiteId: domain.websiteId,
    permission: { resource: 'websites', action: 'update' },
  });
  if (!access.ok) return access.response;

  // live: exempt — it changes no domain (see above); the verification run it may start publishes what it changes (PUSH-7)
  try {
    const outcome = await handleCallback(domainId, { error: str(body?.error), errorDescription: str(body?.errorDescription), state: str(body?.state) }, startDomainVerification);
    return NextResponse.json({ ...outcome, orgId: domain.website.organizationId, websiteId: domain.websiteId });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
