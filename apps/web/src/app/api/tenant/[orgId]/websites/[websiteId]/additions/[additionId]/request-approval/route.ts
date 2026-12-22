import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { additionView } from '@/lib/additions';
import { askForApproval } from '@/lib/addition-approval';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; additionId: string } };

/**
 * POST: the requester asks their organization's approvers to put a ready
 * preview live (ADD-10). 200 with the request; 409 when there is no ready
 * preview, or nobody may approve it (A2: `reason` says which); 422 when the
 * preview has not passed its checks.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
  if (!access.ok) return access.response;
  try {
    const websiteId = access.website!.id;
    // live: published by askForApproval
    const asked = await askForApproval({ orgId: params.orgId, websiteId, additionId: params.additionId, userId: access.userId });
    if (!asked.ok) return NextResponse.json({ error: asked.error, ...(asked.reason ? { reason: asked.reason } : {}) }, { status: asked.status });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.request_approval', extra: { websiteId, additionId: params.additionId, selfApproval: asked.selfApproval } });
    const fresh = await prisma.additionRequest.findFirst({ where: { id: params.additionId, websiteId: access.website!.id } });
    return NextResponse.json({ addition: additionView(fresh!), approvers: asked.approvers, selfApproval: asked.selfApproval, expiresAt: asked.expiresAt });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
