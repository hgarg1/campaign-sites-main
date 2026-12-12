import { NextResponse } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminViewOnce } from '@/lib/audit-log';
import { monitoringHealth } from '@/lib/site-monitor';
import { getRequestUserId } from '@/lib/request-session';

export const dynamic = 'force-dynamic';

/**
 * The service tiles on the monitoring page. Every figure is measured: what the
 * site monitor recorded over 24 hours, the donate-link checks, and a database
 * round trip timed now (lib/site-monitor). Nothing measured is null, never guessed.
 */
export async function GET() {
  const userId = await getRequestUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const hasPermission = await hasSystemAdminPermission(userId, 'system_admin_portal:monitoring:view');
  if (!hasPermission) {
    await logSystemAdminViewOnce({
      action: 'VIEW_HEALTH_STATUS_DENIED',
      resourceType: 'Monitoring',
      resourceId: 'health',
      resourceName: 'View System Health',
      performedBy: userId,
      status: 'failure',
      errorMessage: 'Insufficient permissions',
    });
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    return NextResponse.json(await monitoringHealth(), { status: 200 });
  } catch (error) {
    console.error('Error fetching health status:', error);
    return NextResponse.json({ error: 'Failed to fetch health status' }, { status: 500 });
  }
}
