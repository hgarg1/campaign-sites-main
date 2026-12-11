/**
 * POST /api/admin/organizations/{orgId}/deactivate: deactivate an organization
 * (lib/admin-org-status, shared with the app's admin workspace).
 */

import { NextRequest } from 'next/server';
import { requireAdminForOrgStatus, runOrgStatusRoute } from '@/lib/admin-org-status-route';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdminForOrgStatus(params.orgId, 'deactivate');
  if (!auth.ok) return auth.error;
  return runOrgStatusRoute(request, params.orgId, 'deactivate', auth.userId);
}
