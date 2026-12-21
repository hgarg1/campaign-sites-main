import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { isOrgAccessible, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { WITHDRAWABLE_STATUSES, additionView } from '@/lib/additions';
import { canApprove } from '@/lib/release-approvals';
import { tellWithdrawn } from '@/lib/addition-approval';
import { additionChanged } from '@/lib/live-publish';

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
    let askerRefused = false;
    if (row.requestedById === access.userId) {
      const asker = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
      allowed = asker.ok;
      askerRefused = !asker.ok;
    }
    // An approver acts on someone else's request: a write, so not while the organization is suspended.
    if (!allowed && (await canApprove(params.orgId, access.userId))) {
      if (!(await isOrgAccessible(params.orgId))) return NextResponse.json({ error: 'This organization is suspended or deactivated', reason: 'org_inactive' }, { status: 403 });
      allowed = true;
    }
    if (!allowed) {
      // Their own request, but their role no longer lets them act on additions: say that, not "only the person who asked".
      const error = askerRefused
        ? 'Your role no longer lets you change site additions, so you can’t withdraw this one. Ask an approver to.'
        : 'Only the person who asked, or an approver, can withdraw this request';
      return NextResponse.json({ error }, { status: 403 });
    }
    if (!WITHDRAWABLE_STATUSES.includes(row.status)) return NextResponse.json({ error: `This request is already ${row.status.toLowerCase().replace(/_/g, ' ')}` }, { status: 409 });

    const now = new Date();
    // Both or neither: a withdraw that lost a race leaves the approval as it was. The approval
    // first, then the request: the order a decision takes (addition-approval.ts), so the two
    // never wait on each other.
    class Lost extends Error {}
    const moved = await prisma.$transaction(async (tx) => {
      await tx.releaseApproval.updateMany({ where: { additionRequestId: row.id, websiteId, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: now, decidedBy: access.userId } });
      const r = await tx.additionRequest.updateMany({ where: { id: row.id, websiteId, status: { in: [...WITHDRAWABLE_STATUSES] } }, data: { status: 'WITHDRAWN' } });
      if (r.count !== 1) throw new Lost();
      // A fit still running stops at its next step and spends nothing more (ADD-8).
      if (row.buildJobId) {
        await tx.buildJob.updateMany({ where: { id: row.buildJobId, websiteId, status: { in: ['PENDING', 'IN_PROGRESS'] } }, data: { status: 'CANCELLED', completedAt: now, error: 'The request was withdrawn' } });
      }
      return true;
    }).catch((error) => {
      // Lost to a decision or another withdraw: nothing changed.
      if (error instanceof Lost || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034')) return false;
      throw error;
    });
    if (!moved) return NextResponse.json({ error: 'Someone else changed this request first. It now shows what it is.' }, { status: 409 });
    additionChanged(row.id, websiteId);
    // A notice that fails never fails the withdraw, which has happened.
    await tellWithdrawn({ orgId: params.orgId, websiteId, request: { id: row.id, title: row.title, requestedById: row.requestedById }, from: row.status, actorId: access.userId }).catch(() => undefined);
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.withdraw', extra: { websiteId, additionId: row.id, from: row.status } });
    const fresh = await prisma.additionRequest.findFirst({ where: { id: row.id, websiteId } });
    return NextResponse.json({ addition: additionView(fresh!) });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
