import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { detailsOf, domainView } from '@/lib/domains/site-domains';
import { preflight } from '@/lib/domains/dns-preflight';

export const dynamic = 'force-dynamic';

/**
 * PW-314: the manual setup guide for one domain, checked live: the DNS
 * provider (by nameserver) with its steps, each record's state (found,
 * missing, wrong), records to delete, and warnings. The page polls this.
 */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string; websiteId: string; domainId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    const row = await prisma.siteDomain.findFirst({
      where: { id: params.domainId, websiteId: access.website!.id },
      select: { id: true, hostname: true, status: true, isPrimary: true, verification: true, lastCheckedAt: true, activatedAt: true, retiredAt: true },
    });
    const details = row && detailsOf(row);
    if (!row || !details) return NextResponse.json({ error: 'Domain not found' }, { status: 404 });
    const check = await preflight({ apex: details.apex, records: details.records });
    return NextResponse.json(
      {
        domain: domainView(row),
        provider: { key: check.provider.key, name: check.provider.name, steps: check.provider.steps, dnsUrl: check.provider.dnsUrl(details.apex) },
        nameservers: check.nameservers,
        records: check.records,
        conflicts: check.conflicts,
        warnings: check.warnings,
        emailNote: check.emailNote,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
