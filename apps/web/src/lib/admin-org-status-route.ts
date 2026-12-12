/**
 * The web's suspend, deactivate and reactivate routes for an organization
 * (app/api/admin/organizations/[orgId]/…). Each route calls the guard
 * itself (the claim, refusals audited with the route's _DENIED name), so the
 * route-guard check sees it; then the runner takes a justification and calls
 * changeOrganizationStatus.
 */
import { NextRequest, NextResponse } from 'next/server';
import { hasSystemAdminPermission } from './rbac';
import { logSystemAdminAction } from './audit-log';
import { getRequestUserId } from './request-session';
import { changeOrganizationStatus, type OrgStatusChange } from './admin-org-status';
import { prisma } from './database';

const SPEC: Record<OrgStatusChange, { claim: string; denied: string; failed: string }> = {
  suspend: { claim: 'system_admin_portal:organizations:suspend', denied: 'ORGANIZATION_SUSPEND_DENIED', failed: 'Failed to suspend organization' },
  deactivate: { claim: 'system_admin_portal:organizations:deactivate', denied: 'ORGANIZATION_DEACTIVATE_DENIED', failed: 'Failed to deactivate organization' },
  reactivate: { claim: 'system_admin_portal:organizations:reactivate', denied: 'ORGANIZATION_REACTIVATE_DENIED', failed: 'Failed to reactivate organization' },
};

export type OrgStatusAuth = { ok: true; userId: string } | { ok: false; error: NextResponse };

/** The session, and the action's claim: a refusal is audited under the route's _DENIED name. */
export async function requireAdminForOrgStatus(orgId: string, action: OrgStatusChange): Promise<OrgStatusAuth> {
  const spec = SPEC[action];
  try {
    const userId = await getRequestUserId();
    if (!userId) return { ok: false, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
    if (!(await hasSystemAdminPermission(userId, spec.claim))) {
      await logSystemAdminAction({
        action: spec.denied,
        resourceType: 'Organization',
        resourceId: orgId,
        resourceName: 'Unknown',
        performedBy: userId,
        justification: 'Permission denied',
        status: 'failure',
      });
      return { ok: false, error: NextResponse.json({ error: 'Forbidden: insufficient permissions' }, { status: 403 }) };
    }
    return { ok: true, userId };
  } catch (error) {
    console.error(`${spec.failed}:`, error);
    return { ok: false, error: NextResponse.json({ error: spec.failed }, { status: 500 }) };
  }
}

/**
 * LIVE-16: the organizations directly above this one (its parent and every owner), whose
 * hierarchy pages show its status: the portal tells their open pages. Ids only, to a system
 * admin who may already read them; a failed lookup only means those pages catch up on their
 * own cadence, so it never fails the change that was made.
 */
async function orgsAbove(orgId: string): Promise<string[]> {
  try {
    const [org, owners] = await Promise.all([
      prisma.organization.findUnique({ where: { id: orgId }, select: { parentId: true } }),
      prisma.organizationOwnership.findMany({ where: { childOrgId: orgId, status: 'ACTIVE' }, select: { parentOrgId: true } }),
    ]);
    return [...new Set([org?.parentId, ...owners.map((o) => o.parentOrgId)].filter((id): id is string => !!id))];
  } catch {
    return [];
  }
}

/** After the guard: the justification, then the change. */
export async function runOrgStatusRoute(request: NextRequest, orgId: string, action: OrgStatusChange, userId: string): Promise<NextResponse> {
  const spec = SPEC[action];
  try {
    const body = (await request.json().catch(() => null)) as { justification?: unknown } | null;
    const justification = typeof body?.justification === 'string' ? body.justification.trim() : '';
    if (!justification) return NextResponse.json({ error: 'justification is required' }, { status: 400 });

    const result = await changeOrganizationStatus({ action, orgId, actorId: userId, justification });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ...result.organization, aboveOrgIds: await orgsAbove(orgId) }, { status: 200 });
  } catch (error) {
    console.error(`${spec.failed}:`, error);
    return NextResponse.json({ error: spec.failed }, { status: 500 });
  }
}
