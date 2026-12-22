/**
 * POST /api/mobile/admin/websites/[id]/archive { justification } (MOB-33):
 * archive a website by the web's rules (lib/admin-website-archive: its pages
 * stay up under "This campaign has ended", without donations or forms;
 * nothing is deleted), with the web's websites:delete claim, a reason, and
 * the person's passkey confirmed for this website (MOB-28's step-up, used up
 * here). Audited as on the web, with the channel and device.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, readReason } from '@/lib/mobile-admin-reason';
import { archiveWebsiteFromApp, auditArchiveStepUpRefused, auditWebsiteError, websiteDenial } from '@/lib/mobile-admin-websites';
import { isStepUpTarget, requireStepUp } from '@/lib/mobile-step-up';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { publishAfter, websiteOrgId } from '@/lib/live-later';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  // Not an id: nothing to find, nothing to record.
  if (!isStepUpTarget(params.id)) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.archiveWebsites, websiteDenial('archive', params.id));
  if (!auth.ok) return auth.error;
  // The reason first: a request without one doesn't use up the confirmation.
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  const stepUp = await requireStepUp(auth, { action: 'archive_website', target: params.id });
  if (stepUp) {
    await auditArchiveStepUpRefused(auth, params.id, justification);
    return stepUp;
  }
  try {
    const result = await archiveWebsiteFromApp(auth, params.id, justification);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // As the web's archive: every page showing the website, the admin list, and its organization's
    // website list and usage. The result doesn't carry the organization, so it is read after the response.
    publishSoon(topics.site(params.id).all, topics.admin.websites);
    publishAfter(async () => {
      const orgId = await websiteOrgId(params.id);
      return orgId ? [topics.org(orgId).websites, topics.org(orgId).usage] : [];
    });
    return NextResponse.json({ archivedAt: result.archivedAt.toISOString(), rendererPurged: result.purged });
  } catch (error) {
    logger.error('Mobile admin website archive failed', 'admin', error);
    await auditWebsiteError(auth, 'archive', params.id, justification, error);
    return NextResponse.json({ error: 'Couldn’t archive this website. Try again.' }, { status: 500 });
  }
}
