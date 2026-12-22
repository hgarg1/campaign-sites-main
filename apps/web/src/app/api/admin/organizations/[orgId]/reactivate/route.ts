/**
 * POST /api/admin/organizations/{orgId}/reactivate: reactivate an organization
 * (lib/admin-org-status, shared with the app's admin workspace).
 */

import { NextRequest } from 'next/server';
import { requireAdminForOrgStatus, runOrgStatusRoute } from '@/lib/admin-org-status-route';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdminForOrgStatus(params.orgId, 'reactivate');
  if (!auth.ok) return auth.error;
  const res = await runOrgStatusRoute(request, params.orgId, 'reactivate', auth.userId);
  if (res.ok) {
    // Both portals' pages for it, and the hierarchy pages of the organizations above it.
    const { aboveOrgIds = [] } = (await res.clone().json().catch(() => ({}))) as { aboveOrgIds?: string[] };
    publishSoon(topics.org(params.orgId).all, topics.admin.organizations, topics.admin.hierarchy, ...aboveOrgIds.map((id) => topics.org(id).hierarchy));
  }
  return res;
}
