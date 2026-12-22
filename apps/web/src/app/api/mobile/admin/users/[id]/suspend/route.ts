/**
 * POST /api/mobile/admin/users/[id]/suspend { justification } (MOB-31):
 * suspend a user, by the web's rules (not yourself, not the last active
 * Global_Admin), with the web's claim, a reason, and the person's passkey
 * confirmed for this user (MOB-28's step-up, used up here). Audited as on
 * the web, with the channel and the device.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, auditLifecycleError, auditStepUpRefused, changeUserFromApp, readReason, userDenial } from '@/lib/mobile-admin-users';
import { requireStepUp } from '@/lib/mobile-step-up';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.suspendUsers, userDenial('suspend', params.id));
  if (!auth.ok) return auth.error;
  // The reason first: a request without one doesn't use up the confirmation.
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  const stepUp = await requireStepUp(auth, { action: 'suspend_user', target: params.id });
  if (stepUp) {
    await auditStepUpRefused(auth, { kind: 'user', id: params.id }, justification);
    return stepUp;
  }
  try {
    const result = await changeUserFromApp(auth, 'suspend', params.id, justification);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // As the web's: the user's page, the list, and their own profile. Their live sockets close (PUSH-8) in changeUserLifecycle.
    publishSoon(topics.admin.users, topics.admin.user(params.id), topics.user(params.id).profile);
    return NextResponse.json({ status: 'suspended' });
  } catch (error) {
    logger.error('Mobile admin suspend failed', 'admin', error);
    await auditLifecycleError(auth, 'suspend', params.id, justification, error);
    return NextResponse.json({ error: 'Couldn’t suspend this user. Try again.' }, { status: 500 });
  }
}
