/**
 * POST /api/mobile/admin/organizations/[id]/suspend { justification }
 * (MOB-32): suspend an organization, and so everything active below it, by
 * the web's rules (lib/admin-org-status), with the web's claim, a reason,
 * and the person's passkey confirmed for this organization (MOB-28's
 * step-up, used up here). Audited as on the web, with the channel and device.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, readReason } from '@/lib/mobile-admin-reason';
import { auditOrgError, auditOrgStepUpRefused, changeOrganizationFromApp, orgDenial } from '@/lib/mobile-admin-organizations';
import { requireStepUp } from '@/lib/mobile-step-up';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.suspendOrganizations, orgDenial('suspend', params.id));
  if (!auth.ok) return auth.error;
  // The reason first: a request without one doesn't use up the confirmation.
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  const stepUp = await requireStepUp(auth, { action: 'suspend_organization', target: params.id });
  if (stepUp) {
    await auditOrgStepUpRefused(auth, params.id, justification);
    return stepUp;
  }
  try {
    const result = await changeOrganizationFromApp(auth, 'suspend', params.id, justification);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ status: 'suspended' });
  } catch (error) {
    logger.error('Mobile admin organization suspend failed', 'admin', error);
    await auditOrgError(auth, 'suspend', params.id, justification, error);
    return NextResponse.json({ error: 'Couldn’t suspend this organization. Try again.' }, { status: 500 });
  }
}
