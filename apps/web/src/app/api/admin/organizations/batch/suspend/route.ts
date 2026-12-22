/**
 * Batch suspend organizations endpoint
 * POST /api/admin/organizations/batch/suspend
 *
 * Requires: system_admin_portal:organizations:suspend (the single suspend route's claim)
 * Body: { orgIds: string[], justification: string }
 *
 * Each organization goes through changeOrganizationStatus, as the single
 * route does: only an active one is suspended (a deactivated one is never
 * turned into a suspended one, a deleted one isn't touched), the write is
 * conditional on what was read, the suspension is the platform's (an owner's
 * REACTIVATE can't lift it), each is audited, and its websites follow
 * (org.suspended). Each refusal is listed with its reason.
 */

import { NextRequest, NextResponse } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { changeOrganizationStatus } from '@/lib/admin-org-status';
import { getRequestUserId } from '@/lib/request-session';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const CLAIM = 'system_admin_portal:organizations:suspend';
/** As many as the portal's list selects at once, with room to spare. */
const MAX_ORGS = 100;
const MAX_JUSTIFICATION = 1000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function POST(request: NextRequest) {
  const userId = await getRequestUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    if (!(await hasSystemAdminPermission(userId, CLAIM))) {
      await logSystemAdminAction({
        action: 'BATCH_SUSPEND_ORGANIZATIONS_DENIED',
        resourceType: 'Organizations',
        resourceId: 'batch',
        resourceName: 'Batch suspend organizations',
        performedBy: userId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });
      return NextResponse.json({ error: `Insufficient permissions for ${CLAIM}` }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    const asked: unknown = body?.orgIds;
    if (!Array.isArray(asked) || asked.length === 0) {
      return NextResponse.json({ error: 'orgIds must be a non-empty array' }, { status: 400 });
    }
    if (asked.length > MAX_ORGS || !asked.every((id) => typeof id === 'string' && ID.test(id))) {
      return NextResponse.json({ error: `orgIds must be up to ${MAX_ORGS} organization ids` }, { status: 400 });
    }
    const orgIds = [...new Set(asked as string[])];
    const justification = typeof body?.justification === 'string' ? body.justification.trim() : '';
    if (!justification) {
      return NextResponse.json({ error: 'justification is required' }, { status: 400 });
    }
    if (justification.length > MAX_JUSTIFICATION) {
      return NextResponse.json({ error: `justification is limited to ${MAX_JUSTIFICATION} characters` }, { status: 400 });
    }

    const suspended: string[] = [];
    const failed: { orgId: string; reason: string }[] = [];
    for (const orgId of orgIds) {
      try {
        const result = await changeOrganizationStatus({ action: 'suspend', orgId, actorId: userId, justification, changes: { batch: true } });
        if (result.ok) suspended.push(orgId);
        else failed.push({ orgId, reason: result.error });
      } catch (err) {
        failed.push({ orgId, reason: 'Unexpected error' });
        await logSystemAdminAction({
          action: 'BATCH_SUSPEND_ORGANIZATIONS_ITEM_FAILED',
          resourceType: 'Organization',
          resourceId: orgId,
          resourceName: `Organization ${orgId}`,
          performedBy: userId,
          justification,
          status: 'failure',
          errorMessage: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }

    await logSystemAdminAction({
      action: 'BATCH_SUSPEND_ORGANIZATIONS',
      resourceType: 'Organizations',
      resourceId: 'batch',
      resourceName: `Batch suspended ${suspended.length} organizations`,
      performedBy: userId,
      justification,
      status: suspended.length > 0 ? 'success' : 'failure',
      changes: { suspendedCount: suspended.length, failedCount: failed.length, suspendedIds: suspended },
    });
    if (suspended.length > 0) publishSoon(...suspended.map((id) => topics.org(id).all), topics.admin.organizations, topics.admin.hierarchy);

    return NextResponse.json({
      success: true,
      suspendedCount: suspended.length,
      failedCount: failed.length,
      suspended,
      failed: failed.length > 0 ? failed : undefined,
    });
  } catch (error) {
    console.error('Failed to batch suspend organizations:', error);
    await logSystemAdminAction({
      action: 'BATCH_SUSPEND_ORGANIZATIONS_ERROR',
      resourceType: 'Organizations',
      resourceId: 'batch',
      resourceName: 'Batch suspend organizations - server error',
      performedBy: userId,
      status: 'failure',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    }).catch(() => undefined);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
