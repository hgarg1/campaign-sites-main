/**
 * ADD-16: site additions on the phone. The app decides on an addition the way
 * the web's request page does (approvalContext): the release history says, per
 * addition release, what it is and whether this person may decide on it now
 * (A2, through mayDecide), and the overview flags a site whose addition waits
 * on them. Deciding still goes through the approve route and decideAddition.
 *
 * Only what a decision needs is sent: the request's title, who asked, its
 * status, and (for approvers) whether the review asked for a human look. The
 * prompt, the requester's text and photos stay on the web's request page.
 */
import type { MobileAddition, MobileSite } from '@campaignsites/api-types';
import { prisma } from '@/lib/database';
import { HELD_APPROVAL_EXPIRES_AFTER_MS, askedOthers, mayDecide } from '@/lib/addition-approval';
import { canApprove } from '@/lib/release-approvals';
import { WITHDRAWABLE_STATUSES, requesters } from '@/lib/additions';
import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { checkMemberPermission } from '@/lib/member-policy';

type Release = { id: string; origin?: string | null; approval?: { status: string; expiresAt?: Date | string; decidedAt?: Date | string | null } | null };

/** When an approved addition held for a publisher lapses (the sweep in addition-approval.ts). */
const lapsesAt = (decidedAt: Date | string) => new Date(new Date(decidedAt).getTime() + HELD_APPROVAL_EXPIRES_AFTER_MS);

/**
 * mayDecide, for many requests by one person, without asking it again for
 * each: someone else's request is theirs to decide when they are an approver;
 * their own only as the sole approver, both now and when they asked (A2).
 * The approve route still asks mayDecide itself.
 */
function decider(orgId: string, userId: string, approver: boolean) {
  let own: Promise<boolean> | undefined;
  return async (requesterId: string, fit: unknown): Promise<boolean> => {
    if (!approver) return false;
    if (requesterId !== userId) return true;
    if (askedOthers(fit) > 0) return false;
    own ??= mayDecide(orgId, userId, userId, 0).then((m) => m.ok);
    return own;
  };
}

/** Per addition release of this website, what the app shows and offers this person. */
/** The title a request for a new page asked for, or null. */
function newPageTitle(newPage: unknown): string | null {
  const title = (newPage as { title?: unknown } | null)?.title;
  return typeof title === 'string' ? title : null;
}

export async function additionsForReleases(input: {
  orgId: string;
  websiteId: string;
  userId: string;
  liveReleaseId: string | null;
  releases: Release[];
}): Promise<Map<string, MobileAddition>> {
  const out = new Map<string, MobileAddition>();
  const ids = input.releases.filter((r) => r.origin === 'ADDITION').map((r) => r.id);
  if (!ids.length) return out;
  const requests = await prisma.additionRequest.findMany({
    where: { websiteId: input.websiteId, previewReleaseId: { in: ids } },
    select: { id: true, title: true, status: true, requestedById: true, previewReleaseId: true, baseReleaseId: true, fit: true, pageSlug: true, newPage: true },
  });
  if (!requests.length) return out;
  const own = requests.some((r) => r.requestedById === input.userId && WITHDRAWABLE_STATUSES.includes(r.status));
  const [approver, active, people, asker] = await Promise.all([
    canApprove(input.orgId, input.userId),
    isOrgAccessible(input.orgId),
    // A requester who has left the organization is "A former member", as on the web.
    requesters(requests.map((r) => r.requestedById), input.orgId),
    // ADD-23: withdrawing their own takes the role that asks (the withdraw route checks it again).
    own ? checkMemberPermission(input.orgId, input.userId, 'websites', 'request_addition').catch(() => false) : Promise.resolve(false),
  ]);
  // A suspended organization decides nothing (the approve route refuses it).
  const may = decider(input.orgId, input.userId, approver && active);
  const now = Date.now();
  const open = new Map(
    input.releases
      .filter((r) => r.approval?.status === 'PENDING' && (r.approval.expiresAt === undefined || new Date(r.approval.expiresAt).getTime() > now))
      .map((r) => [r.id, true]),
  );
  const decidedAt = new Map(input.releases.map((r) => [r.id, r.approval?.status === 'APPROVED' ? r.approval.decidedAt : null]));
  for (const r of requests) {
    if (!r.previewReleaseId) continue;
    const approvedAt = r.status === 'APPROVED' ? decidedAt.get(r.previewReleaseId) : null;
    // Made on a live site that has since changed: deciding on it is refused, a fresh preview is coming.
    const stale = r.baseReleaseId !== input.liveReleaseId;
    const decidable = r.status === 'AWAITING_APPROVAL' && open.has(r.previewReleaseId) && !stale;
    out.set(r.previewReleaseId, {
      id: r.id,
      title: r.title,
      status: r.status,
      requestedBy: people.get(r.requestedById)?.name ?? null,
      mine: r.requestedById === input.userId,
      // ADD-23: the requester may stop their own (the withdraw route checks their role and the status again).
      canWithdraw: asker && r.requestedById === input.userId && WITHDRAWABLE_STATUSES.includes(r.status),
      canDecide: decidable && (await may(r.requestedById, r.fit)),
      stale,
      flagged: approver ? (r.fit as { flagged?: unknown } | null)?.flagged === true : null,
      lapsesAt: approvedAt ? lapsesAt(approvedAt).toISOString() : null,
      pageSlug: r.pageSlug,
      newPageTitle: newPageTitle(r.newPage),
    });
  }
  return out;
}

/**
 * The overview's flag for addition releases: one this person may decide on
 * now, or an approved one held for someone who may publish it (and still made
 * on today's live site, so publishing it would work).
 */
export async function additionWaits(
  orgId: string,
  userId: string,
  sites: { id: string; liveReleaseId: string | null }[],
  can: { canPublish: boolean; canApprove: boolean },
): Promise<Map<string, NonNullable<MobileSite['waiting']>>> {
  const out = new Map<string, NonNullable<MobileSite['waiting']>>();
  if (!sites.length || (!can.canPublish && !can.canApprove)) return out;
  // A suspended organization decides nothing (canPublish already says so for publishing).
  const deciding = can.canApprove && (await isOrgAccessible(orgId));
  const statuses = [...(deciding ? ['AWAITING_APPROVAL' as const] : []), ...(can.canPublish ? ['APPROVED' as const] : [])];
  if (!statuses.length) return out;
  const may = decider(orgId, userId, deciding);
  const now = Date.now();
  const requests = await prisma.additionRequest.findMany({
    where: { organizationId: orgId, websiteId: { in: sites.map((s) => s.id) }, status: { in: statuses }, previewReleaseId: { not: null } },
    orderBy: { updatedAt: 'desc' },
    take: 100,
    select: { websiteId: true, status: true, requestedById: true, baseReleaseId: true, fit: true, approval: { select: { status: true, expiresAt: true, decidedAt: true } } },
  });
  const live = new Map(sites.map((s) => [s.id, s.liveReleaseId]));
  for (const r of requests) {
    if (out.get(r.websiteId) === 'approval') continue;
    if (r.baseReleaseId !== live.get(r.websiteId)) continue;
    if (r.status === 'AWAITING_APPROVAL' && r.approval?.status === 'PENDING') {
      if (r.approval.expiresAt.getTime() > now && (await may(r.requestedById, r.fit))) out.set(r.websiteId, 'approval');
    } else if (r.status === 'APPROVED' && r.approval?.status === 'APPROVED' && r.approval.decidedAt && lapsesAt(r.approval.decidedAt).getTime() > now) {
      out.set(r.websiteId, 'publish');
    }
  }
  return out;
}
