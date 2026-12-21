/**
 * MOB-27: the platform-admin workspace's guard (docs/MOBILE_APP_PLAN.md §15).
 *
 * The web admin API stays closed to app sessions (lib/request-session). The
 * app's admin screens use routes under /api/mobile/admin, and every one of them
 * calls requireMobileAdmin first, which admits a request only when:
 *
 *   1. it carries an app session (a bearer token on a live device; a web
 *      cookie is refused, so these routes are no second door into the admin API);
 *   2. the account holds `system_admin_portal:mobile_admin:access` (opt-in per
 *      role; Global_Admin holds it);
 *   3. the session was signed in with a passkey (the token records how), and
 *      that passkey is still live: revoking it ends the admin access at once;
 *   4. it holds the action's own claim, the same one the web route checks.
 *
 * Refusals are 403 with a code the app can explain, never 401: the app signs
 * out on a 401, and a missing claim is no reason to end the session.
 */

import { NextResponse, type NextRequest } from 'next/server';
import type { MobileAdminAccess, MobileAdminCapability, MobileAdminErrorCode } from '@campaignsites/api-types';
import { getRequestSession, type RequestSession } from './request-session';
import { prisma } from './database';
import { checkResolved, resolveSystemAdminPermissions } from './rbac';
import { logSystemAdminAction } from './audit-log';

export const MOBILE_ADMIN_ACCESS = 'system_admin_portal:mobile_admin:access';

/** Each thing the app may offer, and the web's claim behind it. */
export const CAPABILITY_CLAIMS: Record<MobileAdminCapability, string> = {
  alerts: 'system_admin_portal:monitoring:read',
  builds: 'system_admin_portal:jobs:read',
  users: 'system_admin_portal:users:read',
  suspendUsers: 'system_admin_portal:users:suspend',
  reinstateUsers: 'system_admin_portal:users:unsuspend',
  signOutDevices: 'system_admin_portal:security:manage_sessions',
  organizations: 'system_admin_portal:organizations:read',
  suspendOrganizations: 'system_admin_portal:organizations:suspend',
  reactivateOrganizations: 'system_admin_portal:organizations:reactivate',
  websites: 'system_admin_portal:websites:read',
  rebuildWebsites: 'system_admin_portal:websites:write',
  archiveWebsites: 'system_admin_portal:websites:delete',
  previewWebsites: 'system_admin_portal:websites:preview',
  releases: 'system_admin_portal:mobile:read',
};

type Permissions = Awaited<ReturnType<typeof resolveSystemAdminPermissions>>;

export type MobileAdminAuth =
  | { ok: true; userId: string; deviceId: string; session: RequestSession; permissions: Permissions }
  | { ok: false; error: NextResponse };

function refuse(status: 401 | 403, error: string, code?: MobileAdminErrorCode): { ok: false; error: NextResponse } {
  return { ok: false, error: NextResponse.json(code ? { error, code } : { error }, { status }) };
}

/** What an app session may do in the admin workspace, before any one claim. */
export async function readMobileAdminAccess(
  request: Pick<NextRequest, 'cookies' | 'headers'>
): Promise<
  | { kind: 'no_session' }
  | { kind: 'not_app' }
  | { kind: 'ok'; access: MobileAdminAccess; session: RequestSession & { deviceId: string }; permissions: Permissions }
> {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return { kind: 'no_session' };
  if (session.channel !== 'mobile' || !session.deviceId) return { kind: 'not_app' };
  const permissions = await resolveSystemAdminPermissions(session.userId);
  const access: MobileAdminAccess = !checkResolved(permissions, MOBILE_ADMIN_ACCESS)
    ? 'none'
    : session.method !== 'passkey' || !(await signedInWithLivePasskey(session.userId, session.deviceId))
      ? 'passkey_required'
      : 'granted';
  return { kind: 'ok', access, session: { ...session, deviceId: session.deviceId }, permissions };
}

/**
 * Whether the device's session signed in with a passkey that is still the
 * person's and not revoked. A session from before MOB-27 recorded none, and
 * signs in with a passkey again.
 */
async function signedInWithLivePasskey(userId: string, deviceId: string): Promise<boolean> {
  const device = await prisma.mobileDevice.findFirst({
    where: { id: deviceId, userId, revokedAt: null },
    select: { passkeyCredentialId: true },
  });
  if (!device?.passkeyCredentialId) return false;
  const credential = await prisma.passkeyCredential.findFirst({
    where: { id: device.passkeyCredentialId, userId, revokedAt: null },
    select: { id: true },
  });
  return credential !== null;
}

/** The capabilities a resolved permission set allows. */
export function capabilitiesOf(permissions: Permissions): MobileAdminCapability[] {
  return (Object.keys(CAPABILITY_CLAIMS) as MobileAdminCapability[]).filter((c) => checkResolved(permissions, CAPABILITY_CLAIMS[c]));
}

/** How an action's web route audits a refusal for want of its claim (SUSPEND_USER_DENIED on the user), where it differs from ACCESS_DENIED. */
export type DenialAudit = { action: string; resourceType: string; resourceId: string; resourceName: string };

/**
 * Admit an admin-workspace request holding `claim` (see the top of the file).
 * A refusal past the session is audited as on the web: ACCESS_DENIED, or for
 * want of the claim, as the action's web route does (`denial`).
 */
export async function requireMobileAdmin(
  request: Pick<NextRequest, 'cookies' | 'headers'>,
  claim: string,
  denial?: DenialAudit,
): Promise<MobileAdminAuth> {
  const read = await readMobileAdminAccess(request);
  if (read.kind === 'no_session') return refuse(401, 'Unauthorized');
  if (read.kind === 'not_app') return refuse(403, 'Only the mobile app uses these routes.', 'app_only');
  const { access, session, permissions } = read;
  const denied = async (code: MobileAdminErrorCode, error: string) => {
    // Someone who is no admin at all (any campaign user's app) is refused
    // unlogged, so polling these routes can't bury the admins' entries.
    if (code === 'no_mobile_admin_access' && permissions.allowedClaims.length === 0) return refuse(403, error, code);
    const named = code === 'missing_claim' ? denial : undefined;
    await logSystemAdminAction({
      action: named?.action ?? 'ACCESS_DENIED',
      resourceType: named?.resourceType ?? 'Claim',
      resourceId: named?.resourceId ?? (code === 'missing_claim' ? claim : MOBILE_ADMIN_ACCESS),
      resourceName: named?.resourceName ?? (code === 'missing_claim' ? claim : MOBILE_ADMIN_ACCESS),
      performedBy: session.userId,
      status: 'failure',
      errorMessage: `Mobile admin: ${code}`,
      changes: mobileChanges(session.deviceId),
    });
    return refuse(403, error, code);
  };
  if (access === 'none') return denied('no_mobile_admin_access', 'This account can’t use the admin workspace in the app.');
  if (access === 'passkey_required') return denied('passkey_required', 'Sign in with a passkey to use the admin workspace.');
  if (!checkResolved(permissions, claim)) return denied('missing_claim', `Insufficient permissions for ${claim}`);
  return { ok: true, userId: session.userId, deviceId: session.deviceId, session, permissions };
}

/** The audit entry's `changes` for an action taken in the app: which channel, which device. */
/**
 * Whether the account holds mobile admin access. Such an account adds passkeys
 * on the web only: in the app, a copied token (or the password) could add a
 * passkey of someone else's making, and that passkey would then pass step-up
 * and open the admin workspace (found by MOB-28's security audit).
 */
export async function holdsMobileAdmin(userId: string): Promise<boolean> {
  return checkResolved(await resolveSystemAdminPermissions(userId), MOBILE_ADMIN_ACCESS);
}

export function mobileChanges(deviceId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...extra, channel: 'mobile', deviceId };
}
