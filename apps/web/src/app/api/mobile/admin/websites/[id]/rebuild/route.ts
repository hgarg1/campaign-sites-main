/**
 * POST /api/mobile/admin/websites/[id]/rebuild { justification } (MOB-33):
 * start a build through the same admission as the web's (lib/admin-website-
 * rebuild), with the web's websites:write claim and a reason. A rebuild
 * keeps a live site current and never takes one live, so no step-up; an
 * admin may start MAX_REBUILDS in ten minutes. Audited as on the web, with
 * the channel and device.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, readReason } from '@/lib/mobile-admin-reason';
import {
  auditRebuildRateLimited,
  auditWebsiteError,
  MAX_REBUILDS,
  rebuildWebsiteFromApp,
  recentRebuilds,
  websiteDenial,
} from '@/lib/mobile-admin-websites';
import { isStepUpTarget } from '@/lib/mobile-step-up';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  // Not an id: nothing to find, nothing to record.
  if (!isStepUpTarget(params.id)) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.rebuildWebsites, websiteDenial('rebuild', params.id));
  if (!auth.ok) return auth.error;
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  try {
    if ((await recentRebuilds(auth.userId)) >= MAX_REBUILDS) {
      await auditRebuildRateLimited(auth, params.id, justification);
      return NextResponse.json({ error: `You’ve started ${MAX_REBUILDS} builds in the last 10 minutes. Wait a few minutes before starting another.`, reason: 'rate_limited' }, { status: 429 });
    }
    const result = await rebuildWebsiteFromApp(auth, params.id, justification);
    // The organization suspended is a 409 here, not admission's 403: a 403 in the admin API is about the admin's own access.
    if (result.ok === false && result.body.reason === 'org_inactive') {
      return NextResponse.json({ ...result.body, error: 'Its organization is suspended or deactivated, so it can’t be built' }, { status: 409 });
    }
    if (!result.ok) return NextResponse.json(result.body, { status: result.status });
    // As the web's rebuild announces: the website's build, the admin lists and the jobs queue. Each
    // stage after this is the build workflow's to publish (PUSH-7).
    publishSoon(topics.site(params.id).build, topics.admin.websites, topics.admin.jobs);
    return NextResponse.json({ runId: result.runId, publishes: result.publishes }, { status: 202 });
  } catch (error) {
    logger.error('Mobile admin website rebuild failed', 'admin', error);
    await auditWebsiteError(auth, 'rebuild', params.id, justification, error);
    return NextResponse.json({ error: 'Couldn’t start a build. Try again.' }, { status: 500 });
  }
}
