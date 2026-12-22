/**
 * POST /api/mobile/admin/organizations/[id]/reactivate { justification }
 * (MOB-32): reactivate an organization, and what its suspension reached
 * below it, by the web's rules, with the web's claim and a reason. It gives
 * access back, so no step-up (plan §15.1). Audited as on the web, with the
 * channel and device.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, readReason } from '@/lib/mobile-admin-reason';
import { auditOrgError, changeOrganizationFromApp, orgDenial } from '@/lib/mobile-admin-organizations';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { orgIdsAbove, publishAfter } from '@/lib/live-later';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.reactivateOrganizations, orgDenial('reactivate', params.id));
  if (!auth.ok) return auth.error;
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  try {
    const result = await changeOrganizationFromApp(auth, 'reactivate', params.id, justification);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // As the web's suspend and reactivate announce (lib/org-status-action): every page showing the
    // organization, and the admin lists.
    publishSoon(topics.org(params.id).all, topics.admin.organizations, topics.admin.hierarchy);
    // The hierarchy pages of the organizations above it, as the web's route does (found after the response).
    publishAfter(async () => (await orgIdsAbove(params.id)).map((id) => topics.org(id).hierarchy));
    return NextResponse.json({ status: 'active' });
  } catch (error) {
    logger.error('Mobile admin organization reactivate failed', 'admin', error);
    await auditOrgError(auth, 'reactivate', params.id, justification, error);
    return NextResponse.json({ error: 'Couldn’t reactivate this organization. Try again.' }, { status: 500 });
  }
}
