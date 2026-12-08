/**
 * Batch soft-delete users (sets deletedAt), with the single-delete rules.
 * POST /api/admin/users/batch/delete
 * 
 * Requires: system_admin_portal:users:delete
 * Body: { userIds: string[], justification: string }
 */

import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { deleteUserAccount } from '@/lib/admin-user-lifecycle';

export const dynamic = 'force-dynamic';

async function getAuthenticatedUserId() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get('campaignsites_session')?.value;
  if (!sessionToken) return null;
  const parsedToken = await parseAndVerifySessionToken(sessionToken);
  return parsedToken?.userId ?? null;
}

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check permission
    const hasPermission = await hasSystemAdminPermission(
      userId,
      'system_admin_portal:users:delete'
    );

    if (!hasPermission) {
      await logSystemAdminAction({
        action: 'BATCH_DELETE_USERS_DENIED',
        resourceType: 'Users',
        resourceId: 'batch',
        resourceName: 'Batch delete system admin users',
        performedBy: userId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });

      return NextResponse.json(
        { error: 'Insufficient permissions for system_admin_portal:users:delete' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { userIds, justification } = body;

    if (!Array.isArray(userIds) || userIds.length === 0) {
      return NextResponse.json(
        { error: 'userIds must be a non-empty array' },
        { status: 400 }
      );
    }

    if (!justification || typeof justification !== 'string') {
      return NextResponse.json(
        { error: 'justification is required' },
        { status: 400 }
      );
    }

    // Prevent self-deletion
    if (userIds.includes(userId)) {
      return NextResponse.json(
        { error: 'Cannot delete your own account' },
        { status: 400 }
      );
    }

    if (userIds.length > 100 || userIds.some((id: unknown) => typeof id !== 'string')) {
      return NextResponse.json({ error: 'userIds must be at most 100 user ids' }, { status: 400 });
    }

    const deleted: string[] = [];
    const failed: Array<{ userId: string; reason: string }> = [];

    // One at a time, through the same rules as a single delete (not yourself,
    // not the last active global admin), so each item is judged on the state the
    // previous ones left behind.
    for (const delUserId of Array.from(new Set<string>(userIds))) {
      try {
        const result = await deleteUserAccount(delUserId, userId);
        if (!result.ok) {
          failed.push({ userId: delUserId, reason: result.error });
          await logSystemAdminAction({
            action: 'BATCH_DELETE_USERS_ITEM_FAILED',
            resourceType: 'User',
            resourceId: delUserId,
            resourceName: result.user?.email ?? `Unknown user ${delUserId}`,
            performedBy: userId,
            justification,
            status: 'failure',
            errorMessage: result.error,
          });
          continue;
        }

        deleted.push(delUserId);
        await logSystemAdminAction({
          action: 'BATCH_DELETE_USERS_ITEM',
          resourceType: 'User',
          resourceId: delUserId,
          resourceName: result.user.email,
          performedBy: userId,
          justification,
          status: 'success',
        });
      } catch (err) {
        failed.push({
          userId: delUserId,
          reason: err instanceof Error ? err.message : 'Unknown error',
        });

        // Log failure for this item
        await logSystemAdminAction({
          action: 'BATCH_DELETE_USERS_ITEM_FAILED',
          resourceType: 'User',
          resourceId: delUserId,
          resourceName: `Unknown user ${delUserId}`,
          performedBy: userId,
          justification,
          status: 'failure',
          errorMessage: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }

    // Log batch summary
    await logSystemAdminAction({
      action: 'BATCH_DELETE_USERS',
      resourceType: 'Users',
      resourceId: 'batch',
      resourceName: `Batch deleted ${deleted.length} users`,
      performedBy: userId,
      justification,
      status: deleted.length > 0 ? 'success' : 'failure',
      changes: {
        deletedCount: deleted.length,
        failedCount: failed.length,
        deletedIds: deleted,
      },
    });

    return NextResponse.json({
      success: failed.length === 0,
      deletedCount: deleted.length,
      failedCount: failed.length,
      deleted,
      failed: failed.length > 0 ? failed : undefined,
    });
  } catch (error) {
    console.error('Failed to batch delete users:', error);

    const userId = await getAuthenticatedUserId();
    if (userId) {
      await logSystemAdminAction({
        action: 'BATCH_DELETE_USERS_ERROR',
        resourceType: 'Users',
        resourceId: 'batch',
        resourceName: 'Batch delete system admin users - server error',
        performedBy: userId,
        status: 'failure',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
    }

    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
