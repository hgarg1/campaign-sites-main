import { NextRequest } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { runLifecycleRoute, type LifecycleRouteSpec } from '@/lib/admin-user-lifecycle-route';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const UNSUSPEND: LifecycleRouteSpec = {
  action: 'unsuspend',
  claim: 'system_admin_portal:users:unsuspend',
  audit: {
    denied: 'UNSUSPEND_USER_DENIED',
    failed: 'UNSUSPEND_USER_FAILED',
    success: 'UNSUSPEND_USER',
    error: 'UNSUSPEND_USER_ERROR',
  },
  justificationRequired: true,
  successMessage: 'User unsuspended. They can sign in again.',
  resultStatus: 'active',
};

// POST /api/admin/users/[id]/unsuspend - Lift a suspension (clears suspendedAt/suspendedBy).
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const res = await runLifecycleRoute(request, params.id, UNSUSPEND, (adminId) =>
    hasSystemAdminPermission(adminId, 'system_admin_portal:users:unsuspend')
  );
  if (res.ok) publishSoon(topics.admin.users, topics.admin.user(params.id), topics.user(params.id).profile);
  return res;
}
