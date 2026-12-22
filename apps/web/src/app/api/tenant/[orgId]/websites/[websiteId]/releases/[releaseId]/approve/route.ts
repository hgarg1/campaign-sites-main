import { NextRequest, NextResponse } from 'next/server';
import { resumeHook } from 'workflow/api';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { recordDecision, type ApprovalDecision } from '@/lib/release-approvals';
import { decideAddition } from '@/lib/addition-approval';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; releaseId: string } };

/**
 * PW-209: an approver's decision on a release waiting for approval.
 *   body { decision: 'approve' | 'reject', note? }
 *   200 { status: 'APPROVED' | 'REJECTED' }   recorded; the waiting build carries it out
 *   403 not an approver   404 no request   409 already decided, or the build stopped waiting
 *   410 expired
 * Every decision is written to the audit log.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'approve' },
  });
  if (!access.ok) return access.response;

  let body: { decision?: unknown; note?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (body.decision !== 'approve' && body.decision !== 'reject') {
    return NextResponse.json({ error: "decision must be 'approve' or 'reject'" }, { status: 400 });
  }
  const note = typeof body.note === 'string' ? body.note : null;

  try {
    // ADD-10: a site addition's request is decided and carried out here; no build waits on it.
    const pending = await prisma.releaseApproval.findFirst({ where: { releaseId: params.releaseId, websiteId: access.website!.id }, select: { source: true, additionRequestId: true } });
    if (pending?.source === 'ADDITION') {
      const decided = await decideAddition({ orgId: params.orgId, websiteId: access.website!.id, releaseId: params.releaseId, userId: access.userId, decision: body.decision, note });
      if (!decided.ok) return NextResponse.json({ error: decided.error, ...(decided.reason ? { reason: decided.reason } : {}) }, { status: decided.status });
      await writeAuditLog({
        orgId: params.orgId,
        actorUserId: access.userId,
        action: decided.status === 'APPROVED' ? 'website.addition.approve' : 'website.addition.reject',
        extra: {
          websiteId: access.website!.id,
          releaseId: params.releaseId,
          additionId: pending.additionRequestId,
          // A2: a sole approver deciding on their own request is allowed, and always visible here.
          selfApproved: decided.selfApproved,
          ...(note ? { note } : {}),
          ...(decided.status === 'APPROVED' ? { live: decided.live } : {}),
        },
      });
      if (decided.status === 'APPROVED' && decided.live) {
        await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.publish', extra: { websiteId: access.website!.id, releaseId: params.releaseId, additionId: pending.additionRequestId } });
      }
      // live: the addition's own topics are published by decideAddition; the approval shows in the release history.
      publishSoon(
        topics.site(access.website!.id).releases,
        ...(decided.status === 'APPROVED' && decided.live ? [topics.org(params.orgId).websites, topics.admin.websites] : []),
      );
      return NextResponse.json(decided.status === 'APPROVED' ? { status: 'APPROVED', live: decided.live, ...(decided.live ? { liveUrl: decided.liveUrl } : { held: decided.held }) } : { status: 'REJECTED' });
    }

    const result = await recordDecision({
      organizationId: params.orgId,
      websiteId: access.website!.id,
      releaseId: params.releaseId,
      userId: access.userId,
      decision: body.decision,
      note,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: access.userId,
      action: result.status === 'APPROVED' ? 'website.release.approve' : 'website.release.reject',
      extra: { websiteId: access.website!.id, releaseId: params.releaseId, runId: result.runId, ...(note ? { note } : {}) },
    });

    const decisionTopics = [topics.site(access.website!.id).releases, topics.site(access.website!.id).build];
    const payload: ApprovalDecision = { decision: body.decision, userId: access.userId, note };
    try {
      if (!result.token) throw new Error('No build is waiting on this request');
      await resumeHook(result.token, payload);
    } catch (error) {
      // The build stopped waiting (it was cancelled, or crashed). The decision stands on the record,
      // but nothing will act on it: the release stays as it is, for someone to publish or leave.
      logger.warn('Could not resume the build waiting for approval', 'provisioning', {
        releaseId: params.releaseId,
        error: error instanceof Error ? error.message : String(error),
      });
      if (result.status === 'APPROVED') {
        await prisma.siteRelease.updateMany({ where: { websiteId: access.website!.id, id: params.releaseId }, data: { approvedBy: access.userId, approvedAt: new Date() } });
      } else {
        await prisma.siteRelease.updateMany({ where: { websiteId: access.website!.id, id: params.releaseId, status: 'READY' }, data: { status: 'REJECTED' } });
      }
      // The decision is recorded even though no build acts on it.
      publishSoon(...decisionTopics);
      return NextResponse.json(
        { status: result.status, error: 'The build that asked for approval has stopped. The decision is recorded; publish the release from the history if it should go live.' },
        { status: 409 },
      );
    }
    publishSoon(...decisionTopics);
    return NextResponse.json({ status: result.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
