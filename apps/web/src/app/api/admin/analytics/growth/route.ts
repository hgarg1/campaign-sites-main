import { NextRequest, NextResponse } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction, logSystemAdminViewOnce } from '@/lib/audit-log';
import { analyticsGrowth } from '@/lib/admin-analytics';
import { getRequestUserId } from '@/lib/request-session';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest) {
  try {
    const userId = await getRequestUserId();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const hasPermission = await hasSystemAdminPermission(
      userId,
      'system_admin_portal:analytics:view'
    );
    if (!hasPermission) {
      await logSystemAdminAction({
        action: 'VIEW_GROWTH_STATS_DENIED',
        resourceType: 'Analytics',
        resourceId: 'growth',
        resourceName: 'View Growth Stats',
        performedBy: userId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // New records in the last 30 days against the 30 before, as the dashboard's
    // "vs prior 30 days" says; deleted users and organizations are not counted.
    const figures = await analyticsGrowth();

    await logSystemAdminViewOnce({
      action: 'VIEW_GROWTH_STATS',
      resourceType: 'Analytics',
      resourceId: 'growth',
      resourceName: 'View Growth Stats',
      performedBy: userId,
      status: 'success',
    });

    return NextResponse.json(figures, { status: 200 });
  } catch (error) {
    console.error('Error fetching growth stats:', error);
    const userId = await getRequestUserId();
    if (userId) {
      await logSystemAdminViewOnce({
        action: 'VIEW_GROWTH_STATS_ERROR',
        resourceType: 'Analytics',
        resourceId: 'growth',
        performedBy: userId,
        status: 'failure',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
    }
    return NextResponse.json({ error: 'Failed to fetch growth stats' }, { status: 500 });
  }
}
