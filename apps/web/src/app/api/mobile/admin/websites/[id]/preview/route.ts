/**
 * POST /api/mobile/admin/websites/[id]/preview { justification } (MOB-37): a
 * preview link to the website's newest unpublished release, issued as the
 * web's admin route issues one (lib/admin-site-links): the web's
 * websites:preview claim, the organization's policies, a reason, and an audit
 * of every outcome with the channel and device. The link is signed for two
 * hours and never logged. No step-up: as on the web, it shows a release, it
 * changes nothing.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, readReason } from '@/lib/mobile-admin-reason';
import { POLICY_UNREADABLE } from '@/lib/admin-site-links';
import { auditWebsiteError, previewLinkFromApp } from '@/lib/mobile-admin-websites';
import { isStepUpTarget } from '@/lib/mobile-step-up';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  // Not an id: nothing to find, nothing to record.
  if (!isStepUpTarget(params.id)) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  // A missing claim is audited as the web's preview route audits it: ACCESS_DENIED on the claim, not on the website.
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.previewWebsites);
  if (!auth.ok) return auth.error;
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  // live: exempt — it issues a signed link and records an audit entry; nothing a screen shows changes
  try {
    const issued = await previewLinkFromApp(auth, params.id, justification);
    if (!issued.ok) {
      // A policy refusal is a 409 here, not a 403: a 403 in the admin API is about the admin's own access. Said in the app's words.
      if (issued.status === 403) {
        return issued.error === POLICY_UNREADABLE
          ? NextResponse.json({ error: 'Couldn’t check whether preview links are allowed. Try again.' }, { status: 503 })
          : NextResponse.json({ error: 'Preview links are turned off for this organization by its policies.' }, { status: 409 });
      }
      if (issued.status === 409) return NextResponse.json({ error: 'There’s nothing newer than the live site to preview.' }, { status: 409 });
      return NextResponse.json({ error: issued.error }, { status: issued.status });
    }
    return NextResponse.json({ url: issued.url, expiresAt: issued.expiresAt, releaseId: issued.releaseId }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin preview link failed', 'admin', error);
    await auditWebsiteError(auth, 'preview', params.id, justification, error);
    return NextResponse.json({ error: 'Couldn’t make a preview link. Try again.' }, { status: 500 });
  }
}
