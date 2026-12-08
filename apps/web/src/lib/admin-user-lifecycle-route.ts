/**
 * The HTTP side of the per-user suspend, unsuspend and delete routes: session,
 * justification, the shared lifecycle rules, and the audit trail each route
 * already wrote (…_DENIED, …_FAILED, the success action, …_ERROR).
 *
 * The permission check is passed in by the route itself, so each route file
 * shows its own guard (the admin route-guard test looks for it there).
 */

import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { logSystemAdminAction } from '@/lib/audit-log';
import { changeUserLifecycle, type LifecycleAction } from '@/lib/admin-user-lifecycle';

export type LifecycleRouteSpec = {
  action: LifecycleAction;
  claim: string;
  /** Audit action names, as the routes have always written them. */
  audit: { denied: string; failed: string; success: string; error: string };
  /** When false, a missing justification falls back to `defaultJustification`. */
  justificationRequired: boolean;
  defaultJustification?: string;
  successMessage: string;
  resultStatus: 'active' | 'suspended' | 'deleted';
};

async function sessionUserId(): Promise<string | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('campaignsites_session')?.value;
  if (!token) return null;
  return (await parseAndVerifySessionToken(token))?.userId ?? null;
}

export async function runLifecycleRoute(
  request: NextRequest,
  targetId: string,
  spec: LifecycleRouteSpec,
  authorize: (adminId: string) => Promise<boolean>
): Promise<NextResponse> {
  let adminId: string | null = null;
  try {
    adminId = await sessionUserId();
    if (!adminId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    if (!(await authorize(adminId))) {
      await logSystemAdminAction({
        action: spec.audit.denied,
        resourceType: 'User',
        resourceId: targetId,
        resourceName: `User ${targetId}`,
        performedBy: adminId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });
      return NextResponse.json({ error: `Insufficient permissions for ${spec.claim}` }, { status: 403 });
    }

    const body = (await request.json().catch(() => ({}))) as { justification?: unknown };
    const given = typeof body.justification === 'string' ? body.justification.trim() : '';
    if (!given && spec.justificationRequired) {
      return NextResponse.json({ error: 'justification is required' }, { status: 400 });
    }
    const justification = given || spec.defaultJustification || '';

    const result = await changeUserLifecycle(spec.action, targetId, adminId);
    if (!result.ok) {
      await logSystemAdminAction({
        action: spec.audit.failed,
        resourceType: 'User',
        resourceId: targetId,
        resourceName: result.user ? `${result.user.name} (${result.user.email})` : `User ${targetId}`,
        performedBy: adminId,
        justification,
        status: 'failure',
        errorMessage: result.error,
      });
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    await logSystemAdminAction({
      action: spec.audit.success,
      resourceType: 'User',
      resourceId: result.user.id,
      resourceName: `${result.user.name} (${result.user.email})`,
      performedBy: adminId,
      justification,
      status: 'success',
    });

    return NextResponse.json(
      {
        message: spec.successMessage,
        data: { id: result.user.id, email: result.user.email, status: spec.resultStatus },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error(`Failed to ${spec.action} user:`, error);
    if (adminId) {
      await logSystemAdminAction({
        action: spec.audit.error,
        resourceType: 'User',
        resourceId: targetId,
        resourceName: `User ${targetId}`,
        performedBy: adminId,
        status: 'failure',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      }).catch(() => {});
    }
    return NextResponse.json({ error: `Failed to ${spec.action} user` }, { status: 500 });
  }
}
