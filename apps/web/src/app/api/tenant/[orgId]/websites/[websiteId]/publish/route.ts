import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { publishWebsite, releaseSummary } from '@campaignsites/provisioning-core';
import { afterAdditionLive } from '@/lib/addition-approval';
import { reconcileStale } from '@/lib/addition-stale';
import { publishRefusal, refusalResponse } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * PW-108: POST {} publishes the current draft (building a release, or reusing
 * the one for an unchanged draft). POST { releaseId } points the site at that
 * release; an older one is a rollback. Either way it is a pointer move: no
 * rebuild, and the renderer drops its cached copy at once.
 *
 * B14: refused on the Free plan (402 free_plan), which is for drafts. Unpublishing never is.
 */
export async function POST(req: NextRequest, { params }: { params: { orgId: string; websiteId: string } }) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'publish' },
  });
  if (!access.ok) return access.response;

  let releaseId: string | undefined;
  let dropAdditions = false;
  const text = await req.text();
  if (text.trim()) {
    try {
      const body = JSON.parse(text) as { releaseId?: unknown; dropAdditions?: unknown };
      if (body.releaseId !== undefined && typeof body.releaseId !== 'string') throw new Error();
      if (body.dropAdditions !== undefined && typeof body.dropAdditions !== 'boolean') throw new Error();
      releaseId = body.releaseId as string | undefined;
      dropAdditions = body.dropAdditions === true;
    } catch {
      return NextResponse.json({ error: 'Body must be {}, or { "releaseId": "…" }, with an optional "dropAdditions": true' }, { status: 400 });
    }
  }

  try {
    const free = await publishRefusal(params.orgId);
    if (free) return refusalResponse(free);
    const result = await publishWebsite(access.website!, access.userId, { releaseId, dropAdditions });
    if (!result.ok) {
      // An approved addition made on an older live site gets a fresh preview (ADD-10).
      if (result.reason === 'addition_stale') await reconcileStale(access.website!.id);
      return NextResponse.json(
        { error: result.error, ...(result.issues ? { issues: result.issues } : {}), ...(result.reason ? { reason: result.reason } : {}), ...(result.additions ? { additions: result.additions } : {}) },
        { status: result.status },
      );
    }
    // A new live site outdates the previews made on the old one: the additions pages look again,
    // and the look finds them stale (reconcileStale) and announces each. The release history and
    // the site's status in the lists change too.
    if (result.action !== 'unchanged') {
      const site = topics.site(access.website!.id);
      publishSoon(site.additions, site.releases, topics.org(params.orgId).websites, topics.admin.websites);
    }
    if (result.additionWentLive) {
      // The draft gets the section and the requester hears it is live (not again on a rollback); never fails the publish.
      await afterAdditionLive({ orgId: params.orgId, websiteId: access.website!.id, releaseId: result.release.id, userId: access.userId }).catch(() => undefined);
      await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.publish', extra: { websiteId: access.website!.id, releaseId: result.release.id, additionId: result.additionWentLive } });
    }
    if (result.action !== 'unchanged') {
      await writeAuditLog({
        orgId: params.orgId,
        actorUserId: access.userId,
        action: result.action === 'rollback' ? 'website.rollback' : 'website.publish',
        extra: { websiteId: access.website!.id, releaseId: result.release.id, previousReleaseId: result.previousReleaseId, ...(dropAdditions ? { dropAdditions: true } : {}) },
      });
    }
    return NextResponse.json({
      action: result.action,
      release: releaseSummary(result.release),
      previousReleaseId: result.previousReleaseId,
      cacheRefreshed: result.cacheRefreshed,
      warnings: result.warnings,
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
