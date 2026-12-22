import { NextRequest } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { runLifecycleRoute, type LifecycleRouteSpec } from '@/lib/admin-user-lifecycle-route';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const SUSPEND: LifecycleRouteSpec = {
  action: 'suspend',
  claim: 'system_admin_portal:users:suspend',
  audit: { denied: 'SUSPEND_USER_DENIED', failed: 'SUSPEND_USER_FAILED', success: 'SUSPEND_USER', error: 'SUSPEND_USER_ERROR' },
  justificationRequired: true,
  successMessage: 'User suspended. They are signed out and cannot sign in until unsuspended.',
  resultStatus: 'suspended',
};

// POST /api/admin/users/[id]/suspend - Suspend a user account.
// Sets suspendedAt/suspendedBy; the user's sessions stop working at once.
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const res = await runLifecycleRoute(request, params.id, SUSPEND, (adminId) =>
    hasSystemAdminPermission(adminId, 'system_admin_portal:users:suspend')
  );
  if (res.ok) publishSoon(topics.admin.users, topics.admin.user(params.id), topics.user(params.id).profile);
  return res;
}
