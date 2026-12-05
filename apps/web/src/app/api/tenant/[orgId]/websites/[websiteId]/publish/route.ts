import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { releaseSummary } from '@/lib/site-release';
import { publishWebsite } from '@/lib/site-publish';

export const dynamic = 'force-dynamic';

/**
 * PW-108: POST {} publishes the current draft (building a release, or reusing
 * the one for an unchanged draft). POST { releaseId } points the site at that
 * release; an older one is a rollback. Either way it is a pointer move: no
 * rebuild, and the renderer drops its cached copy at once.
 */
export async function POST(req: NextRequest, { params }: { params: { orgId: string; websiteId: string } }) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'publish' },
  });
  if (!access.ok) return access.response;

  let releaseId: string | undefined;
  const text = await req.text();
  if (text.trim()) {
    try {
      const body = JSON.parse(text) as { releaseId?: unknown };
      if (body.releaseId !== undefined && typeof body.releaseId !== 'string') throw new Error();
      releaseId = body.releaseId as string | undefined;
    } catch {
      return NextResponse.json({ error: 'Body must be {} or { "releaseId": "…" }' }, { status: 400 });
    }
  }

  try {
    const result = await publishWebsite(access.website!, access.userId, { releaseId });
    if (!result.ok) {
      return NextResponse.json({ error: result.error, ...(result.issues ? { issues: result.issues } : {}) }, { status: result.status });
    }
    if (result.action !== 'unchanged') {
      await writeAuditLog({
        orgId: params.orgId,
        actorUserId: access.userId,
        action: result.action === 'rollback' ? 'website.rollback' : 'website.publish',
        extra: { websiteId: access.website!.id, releaseId: result.release.id, previousReleaseId: result.previousReleaseId },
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
