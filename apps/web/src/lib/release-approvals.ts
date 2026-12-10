/**
 * PW-209: the approval gate. By default a finished build goes live on its own
 * (D1, go-live-policy.ts). When a system or parent-org policy denies
 * `websites:auto_publish` (publishing is allowed, but a person must do it)
 * and the org has approvers, the run asks them instead of only holding the
 * release:
 *
 *   - approvers are the members whose role grants `websites:approve` (owners
 *     and admins by default; a custom role may grant it), under the same
 *     policy ceiling as every other permission;
 *   - they are notified in the app and by email, and reminded after 48 hours;
 *   - the request expires after 7 days: the release becomes REJECTED and the
 *     run ends;
 *   - approving publishes the release when the org's "publish when approved"
 *     setting is on (the default); otherwise it is marked approved and stays
 *     READY for someone to publish. Rejecting makes it REJECTED.
 *
 * The run waits on a workflow hook whose token is stored on the request; the
 * approve route records the decision and resumes it. Every decision is
 * written to the audit log.
 */
import { NotificationEventType } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { createNotification } from '@/lib/notifications';
import { emailService } from '@/lib/email-service';
import { checkMemberPermission, memberRoleAllows } from '@/lib/member-policy';
import { checkOrgPolicy } from '@/lib/org-policy';
import { checkSystemPolicy } from '@/lib/system-policy';
import { ensureNotificationTemplate, platformDomain } from '@/lib/build-notifications';

import { APPROVAL_EXPIRES_AFTER_MS, type ApprovalDecision } from '@/workflows/provision-site-shared';

export { APPROVAL_EXPIRES_AFTER_MS, APPROVAL_REMIND_AFTER_MS, type ApprovalDecision } from '@/workflows/provision-site-shared';

export const approvalToken = (releaseId: string, runId: string) => `release-approval:${releaseId}:${runId}`;

/** The members the policy names as approvers, with where to reach them. */
export async function approversFor(orgId: string): Promise<Array<{ userId: string; email: string | null; disabledTypes: string[] }>> {
  const [sys, org] = await Promise.all([checkSystemPolicy(orgId, 'websites', 'approve'), checkOrgPolicy(orgId, 'websites', 'approve')]);
  if (!sys.allowed || !org.allowed) return [];
  // Only people who can sign in: a suspended or deleted account is not an approver (and,
  // for a site addition, must not count as "another approver" under A2).
  const members = await prisma.organizationMember.findMany({
    where: { organizationId: orgId, user: { suspendedAt: null, deletedAt: null } },
    include: { customRole: true, user: { select: { email: true, notificationSettings: { select: { disabledTypes: true } } } } },
  });
  return members
    .filter((m) => memberRoleAllows(m, 'websites', 'approve'))
    .map((m) => ({ userId: m.userId, email: m.user.email, disabledTypes: (m.user.notificationSettings?.disabledTypes ?? []) as string[] }));
}

export function canApprove(orgId: string, userId: string): Promise<boolean> {
  return checkMemberPermission(orgId, userId, 'websites', 'approve');
}

/** The org's "publish when approved" setting (on unless turned off). */
export async function publishWhenApproved(orgId: string): Promise<boolean> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { branding: true } });
  const branding = (org?.branding ?? {}) as Record<string, unknown>;
  return branding.autoPublishOnApproval !== false;
}

export type ApprovalRequest = { token: string; expiresAt: string; approvers: number };

/**
 * Opens (or, for a retried step, finds) the request for this run and
 * notifies the approvers once. Null when nobody may approve: the release is
 * then only held, as before.
 */
export async function requestApproval(input: {
  websiteId: string;
  organizationId: string;
  releaseId: string;
  runId: string;
  requestedBy: string;
  now?: Date;
}): Promise<ApprovalRequest | null> {
  const approvers = await approversFor(input.organizationId);
  if (approvers.length === 0) return null;
  const token = approvalToken(input.releaseId, input.runId);
  const existing = await prisma.releaseApproval.findUnique({ where: { releaseId: input.releaseId } });
  // The same version can be a site addition's preview (releases are shared by spec). An open addition
  // request keeps its approval; the run only holds the release.
  if (existing && existing.source === 'ADDITION' && existing.status === 'PENDING') {
    logger.warn('A build reached a release that waits for approval as a site addition', 'provisioning', { releaseId: input.releaseId });
    return null;
  }
  if (existing && existing.runId === input.runId) {
    return { token: existing.token ?? token, expiresAt: existing.expiresAt.toISOString(), approvers: approvers.length };
  }
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + APPROVAL_EXPIRES_AFTER_MS);
  const fields = {
    source: 'RUN' as const,
    additionRequestId: null,
    websiteId: input.websiteId,
    organizationId: input.organizationId,
    runId: input.runId,
    token,
    status: 'PENDING' as const,
    requestedBy: input.requestedBy,
    requestedAt: now,
    remindedAt: null,
    expiresAt,
    decidedBy: null,
    decidedAt: null,
    note: null,
  };
  // A rebuild of the same site asks again for the same release: the new run's request replaces the old one.
  await prisma.$transaction([
    prisma.releaseApproval.upsert({ where: { releaseId: input.releaseId }, create: { releaseId: input.releaseId, ...fields }, update: fields }),
    prisma.siteRelease.updateMany({ where: { id: input.releaseId, status: 'REJECTED' }, data: { status: 'READY' } }),
  ]);
  await notifyApprovers(input, approvers, false);
  return { token, expiresAt: expiresAt.toISOString(), approvers: approvers.length };
}

/** The 48-hour reminder, once, while the request is still open. */
export async function remindApprovers(input: { websiteId: string; organizationId: string; releaseId: string; runId: string; requestedBy: string }): Promise<boolean> {
  const marked = await prisma.releaseApproval.updateMany({
    where: { releaseId: input.releaseId, runId: input.runId, status: 'PENDING', remindedAt: null },
    data: { remindedAt: new Date() },
  });
  if (marked.count !== 1) return false;
  await notifyApprovers(input, await approversFor(input.organizationId), true);
  return true;
}

async function notifyApprovers(
  input: { websiteId: string; organizationId: string; releaseId: string; runId: string; requestedBy: string },
  approvers: Array<{ userId: string; email: string | null; disabledTypes: string[] }>,
  reminder: boolean,
): Promise<void> {
  const type = NotificationEventType.WEBSITE_APPROVAL_REQUESTED;
  const recipients = approvers.filter((a) => !a.disabledTypes.includes(type));
  if (recipients.length === 0) return;
  const site = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { name: true } });
  const name = site?.name ?? 'Your site';
  const title = reminder ? `Reminder: ${name} is waiting for approval` : `${name} is waiting for approval`;
  const body = reminder
    ? `A new version of ${name} has been waiting for approval for two days. It expires in five days if nobody decides.`
    : `A new version of ${name} is built and checked, and needs an approver before it goes live.`;
  const actionUrl = `https://${platformDomain()}/tenant/${input.organizationId}/websites/${input.websiteId}`;
  try {
    await createNotification({
      type,
      title,
      body,
      data: { websiteId: input.websiteId, releaseId: input.releaseId, runId: input.runId, reminder },
      recipientIds: recipients.map((r) => r.userId),
      orgId: input.organizationId,
      actorId: input.requestedBy,
    });
    await ensureNotificationTemplate();
  } catch (error) {
    logger.warn('Could not notify approvers', 'provisioning', { releaseId: input.releaseId, error: error instanceof Error ? error.message : String(error) });
    return;
  }
  for (const r of recipients) {
    if (!r.email) continue;
    try {
      await emailService.send({
        templateKey: 'notification',
        recipient: r.email,
        variables: { title, message: body, actionUrl, actionText: 'Review the release' },
      });
    } catch (error) {
      logger.warn('Could not email an approver', 'provisioning', { releaseId: input.releaseId, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

export type DecideResult =
  /** A build run's request carries the hook to resume; a site addition's (ADD-10) has neither. */
  | { ok: true; status: 'APPROVED' | 'REJECTED'; token: string | null; runId: string | null; source: 'RUN' | 'ADDITION'; additionRequestId: string | null }
  | { ok: false; status: 403 | 404 | 409 | 410; error: string };

/**
 * Records an approver's decision on an open request. The request is closed
 * here (only once: a second decision gets 409), and the caller resumes the
 * waiting run with the returned token.
 */
export async function recordDecision(input: {
  organizationId: string;
  websiteId: string;
  releaseId: string;
  userId: string;
  decision: ApprovalDecision['decision'];
  note?: string | null;
  now?: Date;
}): Promise<DecideResult> {
  if (!(await canApprove(input.organizationId, input.userId))) {
    return { ok: false, status: 403, error: 'Only approvers can decide on a release' };
  }
  const request = await prisma.releaseApproval.findUnique({ where: { releaseId: input.releaseId } });
  if (!request || request.websiteId !== input.websiteId || request.organizationId !== input.organizationId) {
    return { ok: false, status: 404, error: 'There is no approval request for this release' };
  }
  // A site addition's request is decided by lib/addition-approval.ts, under its own rules (A2).
  if (request.source !== 'RUN') return { ok: false, status: 409, error: 'This is a site addition; decide it on its request page' };
  const now = input.now ?? new Date();
  if (request.status !== 'PENDING') return { ok: false, status: 409, error: `This request is already ${request.status.toLowerCase()}` };
  if (request.expiresAt <= now) return { ok: false, status: 410, error: 'This request has expired' };
  const status = input.decision === 'approve' ? 'APPROVED' : 'REJECTED';
  const closed = await prisma.releaseApproval.updateMany({
    where: { id: request.id, status: 'PENDING' },
    data: { status, decidedBy: input.userId, decidedAt: now, note: input.note?.trim().slice(0, 500) || null },
  });
  if (closed.count !== 1) return { ok: false, status: 409, error: 'Someone else decided first' };
  return { ok: true, status, token: request.token, runId: request.runId, source: request.source, additionRequestId: request.additionRequestId };
}

/** Closes a request the run stopped waiting for (it expired), unless someone decided in the meantime. */
export async function expireApproval(releaseId: string, runId: string): Promise<ApprovalDecision | null> {
  const expired = await prisma.releaseApproval.updateMany({
    where: { releaseId, runId, status: 'PENDING' },
    data: { status: 'EXPIRED', decidedAt: new Date() },
  });
  if (expired.count === 1) return null;
  const r = await prisma.releaseApproval.findUnique({ where: { releaseId } });
  if (r?.runId === runId && (r.status === 'APPROVED' || r.status === 'REJECTED') && r.decidedBy) {
    return { decision: r.status === 'APPROVED' ? 'approve' : 'reject', userId: r.decidedBy, note: r.note };
  }
  return null;
}

/** A cancelled run's open request can no longer be decided. */
export async function cancelApprovals(websiteId: string, runId: string): Promise<void> {
  await prisma.releaseApproval.updateMany({ where: { websiteId, runId, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } });
}
