/**
 * POST /api/admin/organizations/{orgId}/suspend: suspend an organization
 * (lib/admin-org-status, shared with the app's admin workspace).
 */

import { NextRequest } from 'next/server';
import { requireAdminForOrgStatus, runOrgStatusRoute } from '@/lib/admin-org-status-route';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdminForOrgStatus(params.orgId, 'suspend');
  if (!auth.ok) return auth.error;
  return runOrgStatusRoute(request, params.orgId, 'suspend', auth.userId);
}
