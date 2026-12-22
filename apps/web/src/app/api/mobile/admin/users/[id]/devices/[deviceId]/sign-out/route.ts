/**
 * POST /api/mobile/admin/users/[id]/devices/[deviceId]/sign-out
 * { justification } (MOB-31): sign one of a user's phones out (a lost or
 * stolen phone), by the web's rules (another Global Admin's phones are
 * theirs), with the web's claim, a reason, and the person's passkey
 * confirmed for this device (MOB-28's step-up). Never the phone asking.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, auditStepUpRefused, readReason, signOutDeviceFromApp } from '@/lib/mobile-admin-users';
import { requireStepUp } from '@/lib/mobile-step-up';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string; deviceId: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.signOutDevices);
  if (!auth.ok) return auth.error;
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  if (params.deviceId === auth.deviceId) {
    return NextResponse.json({ error: 'This is the device you’re using. Sign it out from More.' }, { status: 409 });
  }
  const stepUp = await requireStepUp(auth, { action: 'sign_out_device', target: params.deviceId });
  if (stepUp) {
    await auditStepUpRefused(auth, { kind: 'device', id: params.deviceId }, justification);
    return stepUp;
  }
  try {
    const result = await signOutDeviceFromApp(auth, params.id, params.deviceId, justification);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // As the web's sign-out: the user's page and their devices lists. The phone's live sockets close
    // (PUSH-8) in revokeMobileDevice.
    publishSoon(topics.admin.user(params.id), topics.user(params.id).devices);
    return NextResponse.json({ status: 'signed_out' });
  } catch (error) {
    logger.error('Mobile admin device sign-out failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t sign this device out. Try again.' }, { status: 500 });
  }
}
