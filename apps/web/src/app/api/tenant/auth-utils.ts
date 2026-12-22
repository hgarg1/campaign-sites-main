import { NextResponse } from 'next/server';
import { MemberRole } from '@prisma/client';
import { prisma } from '@/lib/database';
import { verifyAncestorAccess, AccessResult } from '@/lib/cross-org-auth';
import { getEffectiveStatus } from '@/lib/ancestry';
import { checkSystemPolicy } from '@/lib/system-policy';
import { checkOrgPolicy } from '@/lib/org-policy';
import { logger } from '@/lib/logger';
import { getRequestUserId } from '@/lib/request-session';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export async function getAuthUserId(): Promise<string | null> {
  return getRequestUserId(undefined, { allowMobile: true });
}

/**
 * Verifies direct org membership (unchanged from original).
 * Use verifyOrgAccess instead when ancestor access should also be accepted.
 */
export async function verifyOrgMember(userId: string, orgId: string, requiredRoles?: string[]) {
  try {
    const member = await prisma.organizationMember.findFirst({
      where: { userId, organizationId: orgId },
    });
    if (!member) return null;
    if (requiredRoles && !requiredRoles.includes(member.role)) return null;
    return member;
  } catch (error) {
    // Fails closed (null = denied), but log it so a persistent DB fault is not
    // mistaken for a permissions problem.
    logger.error('Membership lookup failed', 'auth', {
      userId,
      orgId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Verifies access to orgId either via direct membership OR ancestor inheritance.
 * Returns the AccessResult (with role + source) on success, null on failure.
 */
export async function verifyOrgAccess(
  userId: string,
  orgId: string,
  minRole: MemberRole = 'MEMBER'
): Promise<AccessResult | null> {
  try {
    const result = await verifyAncestorAccess(userId, orgId, minRole);
    return result.hasAccess ? result : null;
  } catch (error) {
    logger.error('Org access check failed', 'auth', {
      userId,
      orgId,
      minRole,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export async function verifyOrgAdmin(userId: string, orgId: string): Promise<AccessResult | null> {
  return verifyOrgAccess(userId, orgId, 'ADMIN');
}

export async function verifyOrgOwner(userId: string, orgId: string): Promise<AccessResult | null> {
  return verifyOrgAccess(userId, orgId, 'OWNER');
}

export async function isOrgAccessible(orgId: string): Promise<boolean> {
  try {
    const status = await getEffectiveStatus(orgId);
    return status === 'ACTIVE';
  } catch (error) {
    logger.error('Org status check failed', 'auth', {
      orgId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function verifyDescendantAccess(
  userId: string,
  actingOrgId: string,
  targetOrgId: string
): Promise<AccessResult | null> {
  try {
    const actingAccess = await verifyAncestorAccess(userId, actingOrgId, 'ADMIN');
    if (!actingAccess.hasAccess) return null;
    const { isAncestor } = await import('@/lib/ancestry');
    const ancestorCheck = await isAncestor(actingOrgId, targetOrgId);
    if (!ancestorCheck) return null;
    return actingAccess;
  } catch {
    return null;
  }
}

/**
 * Checks the system policy AND parent org policy for a given org + resource + action.
 * Returns a 403 NextResponse if blocked by either layer, or null if allowed.
 */
export async function enforceSystemPolicy(
  orgId: string,
  resource: string,
  action: string
): Promise<NextResponse | null> {
  try {
    const sysResult = await checkSystemPolicy(orgId, resource, action);
    if (!sysResult.allowed) {
      return NextResponse.json(
        {
          error: 'Action blocked by system policy',
          policyId: sysResult.policyId,
          reason: sysResult.reason ?? `${resource}.${action} is restricted by system administrator`,
        },
        { status: 403 }
      );
    }

    const orgResult = await checkOrgPolicy(orgId, resource, action);
    // ADD-3: checkOrgPolicy refuses when it cannot read the policies; say it is an outage, not a denial.
    if (!orgResult.allowed && orgResult.source === 'unavailable') {
      return NextResponse.json({ error: 'Policy check unavailable, please retry' }, { status: 503 });
    }
    if (!orgResult.allowed) {
      return NextResponse.json(
        {
          error: 'Action blocked by parent organization policy',
          source: orgResult.source,
          reason:
            orgResult.reason ?? `${resource}.${action} is restricted by your parent organization`,
        },
        { status: 403 }
      );
    }

    return null;
  } catch (error) {
    // Fail CLOSED. Returning null here would mean "allowed", so a database
    // hiccup or a malformed rules blob would silently disable every policy
    // restriction. 503 rather than 403 so an outage is distinguishable from a
    // deliberate denial.
    logger.error('Policy evaluation failed', 'policy', {
      orgId,
      resource,
      action,
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Policy check unavailable, please retry' }, { status: 503 });
  }
}

/**
 * Writes an audit log entry to ServerLog.
 * Non-fatal — never throws.
 */
export async function writeAuditLog(payload: {
  orgId: string;
  actorUserId: string;
  action:
    | 'member.add'
    | 'member.remove'
    | 'member.role_change'
    | 'invite.create'
    | 'invite.revoke'
    | 'invite.resend'
    | 'invite.accept'
    | 'governance.propose'
    | 'governance.vote'
    | 'governance.cancel'
    | 'governance.tiebreak'
    | 'governance.proxy_grant'
    | 'governance.proxy_revoke'
    | 'website.publish'
    | 'website.unpublish'
    | 'website.rollback'
    | 'website.media.upload'
    | 'website.media.delete'
    | 'website.media.cutout'
    | 'org.site_design.update'
    | 'website.compliance.update'
    | 'website.submissions.view'
    | 'website.supporter_wall.moderate'
    | 'website.entries.view'
    | 'website.entries.create'
    | 'website.entries.update'
    | 'website.submissions.export'
    | 'website.build.cancel'
    | 'website.release.approve'
    | 'website.release.reject'
    // Site additions (docs/SITE_ADDITIONS_PLAN.md)
    | 'website.addition.create'
    | 'website.addition.update'
    | 'website.addition.submit'
    | 'website.addition.withdraw'
    | 'website.addition.request_approval'
    | 'website.addition.approve'
    | 'website.addition.reject'
    | 'website.addition.publish'
    | 'website.ai_edit'
    | 'website.domain.add'
    | 'website.domain.remove'
    | 'website.domain.retire'
    | 'website.domain.primary'
    | 'website.domain.connect'
    | 'billing.checkout'
    | 'billing.portal'
    | 'billing.subscription'
    | 'billing.close'
    | 'file.download';
  targetUserId?: string;
  targetEmail?: string;
  fromRole?: string;
  toRole?: string;
  extra?: Record<string, unknown>;
}): Promise<void> {
  try {
    await prisma.serverLog.create({
      data: {
        level: 'INFO',
        message: `[audit] ${payload.action} in org ${payload.orgId} by ${payload.actorUserId}`,
        source: 'audit',
        metadata: { ...payload } as any,
      },
    });
    // PUSH-7: the admin logs page (its server tab) hears each entry. One topic, not awaited.
    publishSoon(topics.admin.logs);
  } catch {
    // Non-fatal
  }
}

/** How long one person's view of the same list counts as one view (LIVE-12). */
export const VIEW_AUDIT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Audits a view (who looked at supporters' details), once per person, list and
 * page in VIEW_AUDIT_WINDOW_MS: a page left open refreshes itself every few
 * seconds (docs/LIVE_STATE_PLAN.md), and each refresh is not a new look. The
 * check is on the server's own record, so no client can opt out of the audit.
 */
export async function writeViewAudit(payload: Parameters<typeof writeAuditLog>[0]): Promise<void> {
  try {
    const seen = await prisma.serverLog.findFirst({
      where: {
        source: 'audit',
        message: `[audit] ${payload.action} in org ${payload.orgId} by ${payload.actorUserId}`,
        createdAt: { gte: new Date(Date.now() - VIEW_AUDIT_WINDOW_MS) },
        metadata: { path: ['extra'], equals: (payload.extra ?? null) as never },
      },
      select: { id: true },
    });
    if (seen) return;
  } catch {
    // The check failing never skips the audit.
  }
  await writeAuditLog(payload);
}
