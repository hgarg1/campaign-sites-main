import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { isOrgAccessible, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { WITHDRAWABLE_STATUSES, additionView } from '@/lib/additions';
import { canApprove } from '@/lib/release-approvals';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; additionId: string } };

/**
 * POST: stop a request. The requester may withdraw their own; an approver may
 * withdraw anyone's (it is theirs to turn down anyway). Its open approval, if
 * any, is cancelled with it, so the release can never go live through it.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    const websiteId = access.website!.id;
    const row = await prisma.additionRequest.findFirst({ where: { id: params.additionId, websiteId: access.website!.id } });
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    let allowed = false;
    if (row.requestedById === access.userId) {
      const asker = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
      allowed = asker.ok;
    }
    // An approver acts on someone else's request: a write, so not while the organization is suspended.
    if (!allowed && (await canApprove(params.orgId, access.userId))) {
      if (!(await isOrgAccessible(params.orgId))) return NextResponse.json({ error: 'This organization is suspended or deactivated', reason: 'org_inactive' }, { status: 403 });
      allowed = true;
    }
    if (!allowed) return NextResponse.json({ error: 'Only the person who asked, or an approver, can withdraw this request' }, { status: 403 });
    if (!WITHDRAWABLE_STATUSES.includes(row.status)) return NextResponse.json({ error: `This request is already ${row.status.toLowerCase().replace(/_/g, ' ')}` }, { status: 409 });

    const now = new Date();
    // Both or neither: a withdraw that lost a race leaves the approval as it was.
    const moved = await prisma.$transaction(async (tx) => {
      const r = await tx.additionRequest.updateMany({ where: { id: row.id, websiteId, status: { in: [...WITHDRAWABLE_STATUSES] } }, data: { status: 'WITHDRAWN' } });
      if (r.count !== 1) return false;
      await tx.releaseApproval.updateMany({ where: { additionRequestId: row.id, websiteId, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: now, decidedBy: access.userId } });
      // A fit still running stops at its next step and spends nothing more (ADD-8).
      if (row.buildJobId) {
        await tx.buildJob.updateMany({ where: { id: row.buildJobId, websiteId, status: { in: ['PENDING', 'IN_PROGRESS'] } }, data: { status: 'CANCELLED', completedAt: now, error: 'The request was withdrawn' } });
      }
      return true;
    });
    if (!moved) return NextResponse.json({ error: 'This request changed meanwhile. Reload it.' }, { status: 409 });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.withdraw', extra: { websiteId, additionId: row.id, from: row.status } });
    const fresh = await prisma.additionRequest.findFirst({ where: { id: row.id, websiteId } });
    return NextResponse.json({ addition: additionView(fresh!) });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
