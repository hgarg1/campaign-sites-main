import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { removeDomain } from '@/lib/domains/site-domains';

export const dynamic = 'force-dynamic';

/**
 * PW-303: DELETE detaches the domain (with its www half, for an apex) and
 * answers with the records the tenant should now delete. 202 when the
 * hosting provider could not be reached: the domain stays REMOVING, is no
 * longer served, and the sweep finishes it.
 */
export async function DELETE(_req: NextRequest, { params }: { params: { orgId: string; websiteId: string; domainId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } });
  if (!access.ok) return access.response;
  try {
    const result = await removeDomain(access.website!, params.domainId);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: access.userId,
      action: 'website.domain.remove',
      extra: { websiteId: access.website!.id, hostnames: [...result.value.removed, ...result.value.pending] },
    });
    return NextResponse.json(result.value, { status: result.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
