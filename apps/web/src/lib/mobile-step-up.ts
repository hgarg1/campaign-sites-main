/**
 * MOB-28: step-up for the admin workspace (docs/MOBILE_APP_PLAN.md §15).
 *
 * A destructive admin action (suspending a user or an organization, archiving
 * a website, signing a device out) needs its own confirmation with one of the
 * person's own passkeys, with user verification: Face ID, Touch ID, a
 * fingerprint or the device's lock.
 *
 * - Bound: the challenge names the action and its target, this person and this
 *   device, and is marked for step-up, so a sign-in challenge (or one for
 *   another device, person, action or target) is never accepted, nor this one
 *   at sign-in. Asking for it needs the action's own claim.
 * - Single use: the device row keeps only the challenge it may answer next,
 *   and confirming consumes it before the passkey is checked, so a captured
 *   answer can't be replayed, nor two requests race on one. The confirmation
 *   then opens that one action on that one target, once, for STEP_UP_WINDOW_MS;
 *   the action's route consumes it.
 * - Recorded server-side, on the device: the app can't claim it.
 * - Failures are 400 or 403, never 401, which signs the app out.
 */

import { generateAuthenticationOptions } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON } from '@simplewebauthn/types';
import { NextResponse } from 'next/server';
import type { StepUpAction, StepUpChallenge } from '@campaignsites/api-types';
import { prisma } from './database';
import { decodeChallengeToken, encodeChallengeToken, verifyPasskeyAssertion } from './passkey-sign-in';
import { logSystemAdminAction } from './audit-log';
import { CAPABILITY_CLAIMS, mobileChanges } from './mobile-admin';

/** How long a confirmation stays open for its action. */
export const STEP_UP_WINDOW_MS = 2 * 60_000;
const PREFIX = 'mobile-step-up';
const TARGET = /^[A-Za-z0-9_-]{1,64}$/;

/** Each action that needs step-up, and the claim needed to ask for it. */
export const STEP_UP_CLAIMS: Record<StepUpAction, string> = {
  suspend_user: CAPABILITY_CLAIMS.suspendUsers,
  sign_out_device: CAPABILITY_CLAIMS.signOutDevices,
  suspend_organization: CAPABILITY_CLAIMS.suspendOrganizations,
  archive_website: CAPABILITY_CLAIMS.archiveWebsites,
};

export function isStepUpAction(value: unknown): value is StepUpAction {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STEP_UP_CLAIMS, value);
}

export function isStepUpTarget(value: unknown): value is string {
  return typeof value === 'string' && TARGET.test(value);
}

type Who = { userId: string; deviceId: string };
type What = { action: StepUpAction; target: string };

const grant = (what: What) => `${what.action}:${what.target}`;

/** A challenge for this person's own passkeys, which this device alone may answer next. Null if they have none. */
export async function createStepUpChallenge(who: Who, what: What, rpID: string): Promise<StepUpChallenge | null> {
  const credentials = await prisma.passkeyCredential.findMany({
    where: { userId: who.userId, revokedAt: null },
    select: { credentialId: true, transports: true },
  });
  if (credentials.length === 0) return null;
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
    allowCredentials: credentials.map((c) => ({
      id: Buffer.from(c.credentialId).toString('base64url'),
      transports: c.transports as AuthenticatorTransport[],
    })),
  });
  const saved = await prisma.mobileDevice.updateMany({
    where: { id: who.deviceId, userId: who.userId, revokedAt: null },
    data: { stepUpChallenge: options.challenge },
  });
  if (saved.count !== 1) return null;
  return {
    options: options as StepUpChallenge['options'],
    challengeToken: encodeChallengeToken(
      [PREFIX, who.userId, who.deviceId, what.action, what.target, options.challenge].join(':')
    ),
  };
}

export type StepUpOutcome = { ok: true; until: Date; action: StepUpAction; target: string } | { ok: false; status: 400 | 403; error: string };

/** Check the answer, consume the challenge, and open its one action. Audited either way. */
export async function confirmStepUp(
  who: Who,
  input: { challengeToken?: unknown; response?: unknown },
  rp: { rpID: string; origins: string[] },
  now = new Date()
): Promise<StepUpOutcome> {
  const fail = async (status: 400 | 403, error: string, what?: What): Promise<StepUpOutcome> => {
    await audit(who, 'failure', what, error);
    return { ok: false, status, error };
  };
  const decoded = typeof input.challengeToken === 'string' ? decodeChallengeToken(input.challengeToken, now.getTime()) : null;
  if (!decoded) return fail(400, 'The confirmation took too long. Try again.');
  const [prefix, userId, deviceId, action, target, challenge, ...rest] = decoded.split(':');
  if (
    prefix !== PREFIX ||
    userId !== who.userId ||
    deviceId !== who.deviceId ||
    !isStepUpAction(action) ||
    !isStepUpTarget(target) ||
    !challenge ||
    rest.length > 0
  ) {
    return fail(400, 'That confirmation isn’t for this device. Try again.');
  }
  const what = { action, target };
  // Consumed first, so it is single use even if the check below fails or two requests race.
  const consumed = await prisma.mobileDevice.updateMany({
    where: { id: who.deviceId, userId: who.userId, revokedAt: null, stepUpChallenge: challenge },
    data: { stepUpChallenge: null },
  });
  if (consumed.count !== 1) return fail(400, 'That confirmation was already used. Try again.', what);

  const result = await verifyPasskeyAssertion({
    response: (input.response ?? null) as AuthenticationResponseJSON | null,
    expectedChallenge: challenge,
    rpID: rp.rpID,
    origins: rp.origins,
    requireUserVerification: true,
  });
  if (!result.ok) return fail(403, 'The passkey didn’t confirm it’s you. Try again.', what);
  if (result.user.id !== who.userId) return fail(403, 'That passkey belongs to another account.', what);

  const opened = await prisma.mobileDevice.updateMany({
    where: { id: who.deviceId, userId: who.userId, revokedAt: null },
    data: { stepUpGrant: grant(what), stepUpAt: now },
  });
  if (opened.count !== 1) return fail(403, 'This device was signed out.', what);
  await audit(who, 'success', what);
  return { ok: true, until: new Date(now.getTime() + STEP_UP_WINDOW_MS), ...what };
}

/**
 * For a destructive action's route, after requireMobileAdmin: consumes this
 * device's confirmation of exactly this action on this target, if it is open.
 * Null when it was (go ahead), else the 403 to return.
 */
export async function requireStepUp(who: Who, what: What, now = new Date()): Promise<NextResponse | null> {
  const used = await prisma.mobileDevice.updateMany({
    where: {
      id: who.deviceId,
      userId: who.userId,
      revokedAt: null,
      stepUpGrant: grant(what),
      stepUpAt: { gte: new Date(now.getTime() - STEP_UP_WINDOW_MS), lte: now },
    },
    data: { stepUpGrant: null },
  });
  if (used.count === 1) return null;
  return NextResponse.json({ error: 'Confirm it’s you first.', code: 'step_up_required' }, { status: 403 });
}

async function audit(who: Who, status: 'success' | 'failure', what?: What, errorMessage?: string) {
  await logSystemAdminAction({
    action: 'MOBILE_ADMIN_STEP_UP',
    resourceType: 'MobileDevice',
    resourceId: who.deviceId,
    performedBy: who.userId,
    status,
    errorMessage,
    changes: mobileChanges(who.deviceId, what ? { stepUpAction: what.action, stepUpTarget: what.target } : {}),
  });
}
