/**
 * The admin workspace's step-up (MOB-28, lib/mobile-step-up):
 *
 *   GET ?action=<StepUpAction>&target=<id> → { options, challengeToken }: a
 *       challenge for this person's own passkeys, user verification required,
 *       for that one action on that one target. Needs the action's own claim.
 *   POST { challengeToken, response } → { until }: confirmed; that action may
 *       be taken once, on this device, until then.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { StepUpResult } from '@campaignsites/api-types';
import { MOBILE_ADMIN_ACCESS, requireMobileAdmin } from '@/lib/mobile-admin';
import { STEP_UP_CLAIMS, confirmStepUp, createStepUpChallenge, isStepUpAction, isStepUpTarget } from '@/lib/mobile-step-up';
import { getRpConfig } from '@/lib/passkey-sign-in';
import { androidPasskeyOrigins } from '@/lib/mobile-app-links';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request: NextRequest) {
  const action = request.nextUrl.searchParams.get('action');
  const target = request.nextUrl.searchParams.get('target');
  const auth = await requireMobileAdmin(request, isStepUpAction(action) ? STEP_UP_CLAIMS[action] : MOBILE_ADMIN_ACCESS);
  if (!auth.ok) return auth.error;
  if (!isStepUpAction(action) || !isStepUpTarget(target)) {
    return NextResponse.json({ error: 'Say which action, on what.', code: 'invalid_step_up' }, { status: 400 });
  }
  const challenge = await createStepUpChallenge(auth, { action, target }, getRpConfig(request).rpID);
  if (!challenge) {
    return NextResponse.json({ error: 'This account has no passkey to confirm with.', code: 'no_passkey' }, { status: 400 });
  }
  return NextResponse.json(challenge, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  // live: exempt — a confirmed step-up is held for the next action on this phone; no screen shows it
  const auth = await requireMobileAdmin(request, MOBILE_ADMIN_ACCESS);
  if (!auth.ok) return auth.error;
  const body = ((await request.json().catch(() => null)) ?? {}) as { challengeToken?: unknown; response?: unknown };
  const { rpID, origin } = getRpConfig(request);
  const outcome = await confirmStepUp(auth, body, { rpID, origins: [origin, ...androidPasskeyOrigins()] });
  if (!outcome.ok) return NextResponse.json({ error: outcome.error, code: 'step_up_failed' }, { status: outcome.status });
  const result: StepUpResult = { until: outcome.until.toISOString() };
  return NextResponse.json(result, { headers: NO_STORE });
}
