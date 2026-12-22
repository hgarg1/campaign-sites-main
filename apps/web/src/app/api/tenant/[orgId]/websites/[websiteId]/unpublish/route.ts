import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { unpublishWebsite } from '@campaignsites/provisioning-core';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * PW-108: clears the live pointer; the site answers 404 right away. Releases
 * are kept, so publishing again needs no rebuild. Gated by the same
 * `websites:publish` permission as publishing.
 */
export async function POST(_req: NextRequest, { params }: { params: { orgId: string; websiteId: string } }) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'publish' },
  });
  if (!access.ok) return access.response;

  try {
    const result = await unpublishWebsite(access.website!);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    if (result.changed) {
      await writeAuditLog({
        orgId: params.orgId,
        actorUserId: access.userId,
        action: 'website.unpublish',
        extra: { websiteId: access.website!.id, previousReleaseId: result.previousReleaseId },
      });
    }
    if (result.changed) {
      const site = topics.site(access.website!.id);
      publishSoon(site.releases, site.additions, topics.org(params.orgId).websites, topics.admin.websites);
    }
    return NextResponse.json({ changed: result.changed, previousReleaseId: result.previousReleaseId, cacheRefreshed: result.cacheRefreshed });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
