/**
 * ADD-10: a site addition's preview goes live through its organization's
 * approvers (docs/SITE_ADDITIONS_PLAN.md, Phase 4).
 *
 *   ask     - the requester asks once the preview is ready. A ReleaseApproval
 *             { source: ADDITION } opens on the preview release, and the
 *             approvers hear of it in the app and by email.
 *   decide  - through the existing approve route. Rule A2: someone other than
 *             the requester decides when the org has another approver; a sole
 *             approver may approve their own request unless a system or
 *             parent-org policy denies `websites:self_approve`.
 *   go live - on approval, the D1 rule: published now unless a policy holds
 *             it, or the org turned "publish when approved" off. Then it waits,
 *             APPROVED, for someone with `websites:publish`. Either way the
 *             release goes live only over the live release it was made on
 *             (site-publish.ts checks it, in the same swap that moves the
 *             pointer), so approving never undoes what went live since.
 *   sweep   - hourly (hygiene): a reminder after 48 hours, expiry after 7 days,
 *             and fits whose run died are marked failed.
 *
 * There is no workflow waiting on an addition's approval: the decision is
 * carried out here, so nothing here takes a run id or a hook token.
 */
import { NotificationEventType, Prisma } from '@prisma/client';
import { pathToSlug, publishWebsite } from '@campaignsites/provisioning-core';
import { NAV_MAX_ITEMS, siteNav, type SiteSpec } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { createNotification } from '@/lib/notifications';
import { emailService } from '@/lib/email-service';
import { checkMemberPermission, memberRoleAllows } from '@/lib/member-policy';
import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { checkOrgPolicy } from '@/lib/org-policy';
import { checkSystemPolicy } from '@/lib/system-policy';
import { ensureNotificationTemplate } from '@/lib/build-notifications';
import { platformDomain, platformSiteHost } from '@/lib/site-address';
import { autoPublishDecision } from '@/lib/go-live-policy';
import { publishRefusal } from '@/lib/billing/gates';
import { APPROVAL_EXPIRES_AFTER_MS, APPROVAL_REMIND_AFTER_MS, approversFor, canApprove, publishWhenApproved } from '@/lib/release-approvals';
import { reconcileStale } from '@/lib/addition-stale';
import { ADDITION_LIMITS } from '@/lib/additions';
import { tellStaff } from '@/lib/addition-staff';
import { additionChanged, publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

type Approver = { userId: string; email: string | null; disabledTypes: string[] };

/** An approval held for a person to publish lapses after this long (ADD-10). */
export const HELD_APPROVAL_EXPIRES_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

/** The members who may publish the site now (role and policy), who can sign in. */
async function publishersFor(orgId: string): Promise<Approver[]> {
  const [sys, org] = await Promise.all([checkSystemPolicy(orgId, 'websites', 'publish'), checkOrgPolicy(orgId, 'websites', 'publish')]).catch(() => [{ allowed: false }, { allowed: false }]);
  if (!sys.allowed || !org.allowed) return [];
  const members = await prisma.organizationMember.findMany({
    where: { organizationId: orgId, user: { suspendedAt: null, deletedAt: null } },
    include: { customRole: true, user: { select: { email: true, notificationSettings: { select: { disabledTypes: true } } } } },
  });
  return members
    .filter((m) => memberRoleAllows(m, 'websites', 'publish'))
    .map((m) => ({ userId: m.userId, email: m.user.email, disabledTypes: (m.user.notificationSettings?.disabledTypes ?? []) as string[] }));
}

export type ApproverSet =
  | { ok: true; approvers: Approver[]; selfApproval: boolean }
  | { ok: false; reason: 'nobody' | 'self_denied'; message: string };

/** `websites:self_approve` is a policy ceiling only: no role grants or takes it. */
async function selfApprovalAllowed(orgId: string): Promise<boolean> {
  try {
    const [sys, org] = await Promise.all([checkSystemPolicy(orgId, 'websites', 'self_approve'), checkOrgPolicy(orgId, 'websites', 'self_approve')]);
    return sys.allowed && org.allowed;
  } catch {
    return false;
  }
}

/** Who decides on this requester's addition (A2). */
export async function additionApprovers(orgId: string, requesterId: string): Promise<ApproverSet> {
  const all = await approversFor(orgId);
  const others = all.filter((a) => a.userId !== requesterId);
  if (others.length) return { ok: true, approvers: others, selfApproval: false };
  const self = all.find((a) => a.userId === requesterId);
  if (!self) return { ok: false, reason: 'nobody', message: 'Nobody in your organization may approve site changes. An owner can give someone that permission.' };
  if (!(await selfApprovalAllowed(orgId))) {
    return { ok: false, reason: 'self_denied', message: 'You are the only approver here, and a policy says nobody approves their own addition. Another approver is needed.' };
  }
  return { ok: true, approvers: [self], selfApproval: true };
}

/** How many other approvers were asked when approval was asked for (stored on the request). */
export const askedOthers = (fit: unknown): number => Number(((fit ?? {}) as { approval?: { askedOthers?: unknown } }).approval?.askedOthers ?? 0) || 0;

/**
 * May this user decide on this request now? A requester may approve their own
 * only as the sole approver, both now and when they asked: removing or
 * demoting the approvers who were asked does not make it theirs to decide.
 */
export async function mayDecide(orgId: string, userId: string, requesterId: string, othersAsked = 0): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await canApprove(orgId, userId))) return { ok: false, error: 'Only approvers can decide on a site addition' };
  if (userId !== requesterId) return { ok: true };
  if (othersAsked > 0) return { ok: false, error: 'Other approvers were asked to decide on your request, so one of them decides. If none of them can any more, withdraw it and ask again.' };
  const set = await additionApprovers(orgId, requesterId);
  if (set.ok && set.selfApproval) return { ok: true };
  return { ok: false, error: set.ok ? 'Another approver in your organization decides on your own request' : set.message };
}

async function siteAndLink(websiteId: string) {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { id: true, slug: true, name: true, organizationId: true, liveReleaseId: true, domains: { where: { status: 'ACTIVE', isPrimary: true }, select: { hostname: true }, take: 1 } },
  });
  return site ? { site, liveUrl: `https://${site.domains[0]?.hostname ?? platformSiteHost(site.slug)}` } : null;
}

const requestPath = (orgId: string, websiteId: string, id: string) => `/tenant/${orgId}/websites/${websiteId}/additions/${id}`;

/** In the app, then by email; a notice that fails never fails the action. */
export async function tell(input: {
  type: NotificationEventType;
  orgId: string;
  recipients: Approver[];
  title: string;
  body: string;
  /** The body for a phone's lock screen, when body quotes a note (lib/push). */
  pushBody?: string;
  path: string;
  actionText: string;
  data: Record<string, unknown>;
  actorId?: string;
}): Promise<void> {
  const recipients = input.recipients.filter((r) => !r.disabledTypes.includes(input.type));
  if (!recipients.length) return;
  try {
    await createNotification({
      type: input.type,
      title: input.title,
      body: input.body,
      ...(input.pushBody ? { pushBody: input.pushBody } : {}),
      data: { ...input.data, actionPath: input.path },
      recipientIds: recipients.map((r) => r.userId),
      orgId: input.orgId,
      ...(input.actorId ? { actorId: input.actorId } : {}),
    });
    await ensureNotificationTemplate();
  } catch (error) {
    logger.warn('Site addition notice failed', 'provisioning', { type: input.type, error: error instanceof Error ? error.message : String(error) });
    return;
  }
  for (const r of recipients) {
    if (!r.email) continue;
    await emailService
      .send({ templateKey: 'notification', recipient: r.email, variables: { title: input.title, message: input.body, actionUrl: `https://${platformDomain()}${input.path}`, actionText: input.actionText } })
      .catch((error: unknown) => logger.warn('Site addition email failed', 'provisioning', { type: input.type, error: error instanceof Error ? error.message : String(error) }));
  }
}

/** The requester, as a recipient, while they may still ask for additions. */
export async function requesterRecipient(orgId: string, userId: string): Promise<Approver[]> {
  if (!(await checkMemberPermission(orgId, userId, 'websites', 'request_addition').catch(() => false))) return [];
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, notificationSettings: { select: { disabledTypes: true } } } });
  return user ? [{ userId, email: user.email, disabledTypes: (user.notificationSettings?.disabledTypes ?? []) as string[] }] : [];
}

export type AskResult = { ok: true; approvers: number; selfApproval: boolean; expiresAt: string } | { ok: false; status: 404 | 409 | 422; error: string; reason?: string };

/** The requester asks for approval of a ready preview. */
export async function askForApproval(input: { orgId: string; websiteId: string; additionId: string; userId: string; now?: Date }): Promise<AskResult> {
  // A preview the live site has outdated is caught first.
  await reconcileStale(input.websiteId);
  const request = await prisma.additionRequest.findFirst({ where: { id: input.additionId, websiteId: input.websiteId } });
  if (!request) return { ok: false, status: 404, error: 'Not found' };
  if (request.requestedById !== input.userId) return { ok: false, status: 409, error: 'Only the person who asked for it can ask for approval' };
  if (request.status !== 'PREVIEW_READY' || !request.previewReleaseId) {
    return { ok: false, status: 409, error: request.status === 'STALE' ? 'The live site changed, so a fresh preview is being prepared. Ask once it is ready.' : 'There is no ready preview to approve' };
  }
  const release = await prisma.siteRelease.findFirst({ where: { id: request.previewReleaseId, websiteId: input.websiteId }, select: { verification: true } });
  const checks = release?.verification as { ok?: boolean } | null | undefined;
  if (!checks || checks.ok === false) return { ok: false, status: 422, error: 'The preview has not passed its checks' };

  const set = await additionApprovers(input.orgId, input.userId);
  if (!set.ok) return { ok: false, status: 409, error: set.message, reason: set.reason };

  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + APPROVAL_EXPIRES_AFTER_MS);
  const releaseId = request.previewReleaseId;
  const asked = await prisma.$transaction(async (tx) => {
    const moved = await tx.additionRequest.updateMany({
      where: { id: request.id, websiteId: input.websiteId, status: 'PREVIEW_READY', previewReleaseId: releaseId },
      // Who was asked decides who may decide (A2): see mayDecide.
      data: { status: 'AWAITING_APPROVAL', fit: { ...((request.fit ?? {}) as object), approval: { askedOthers: set.selfApproval ? 0 : set.approvers.length, askedAt: now.toISOString() } } },
    });
    if (moved.count !== 1) return false;
    // The release is the addition's own (addition-assemble.ts), so no build's request shares the row.
    const existing = await tx.releaseApproval.findUnique({ where: { releaseId }, select: { source: true, additionRequestId: true } });
    if (existing && (existing.source !== 'ADDITION' || existing.additionRequestId !== request.id)) throw new Error('The preview release already has another approval request');
    const fields = {
      source: 'ADDITION' as const,
      additionRequestId: request.id,
      websiteId: input.websiteId,
      organizationId: input.orgId,
      runId: null,
      token: null,
      status: 'PENDING' as const,
      requestedBy: input.userId,
      requestedAt: now,
      remindedAt: null,
      expiresAt,
      decidedBy: null,
      decidedAt: null,
      note: null,
    };
    await tx.releaseApproval.upsert({ where: { releaseId }, create: { releaseId, ...fields }, update: fields });
    return true;
  });
  if (!asked) return { ok: false, status: 409, error: 'Someone else changed this request first. It now shows what it is.' };
  additionChanged(request.id, input.websiteId);

  const link = await siteAndLink(input.websiteId);
  const name = link?.site.name ?? 'your site';
  await tell({
    type: NotificationEventType.ADDITION_APPROVAL_REQUESTED,
    orgId: input.orgId,
    recipients: set.approvers,
    title: set.selfApproval ? `Your addition to ${name} is ready for your approval` : `An addition to ${name} needs approval`,
    body: set.selfApproval
      ? `“${request.title}” has a preview. You are the only approver, so you decide whether it goes live. It expires in 7 days.`
      : `“${request.title}” has a preview and needs an approver before it goes live. It expires in 7 days.`,
    path: requestPath(input.orgId, input.websiteId, request.id),
    actionText: 'Review the addition',
    data: { additionId: request.id, websiteId: input.websiteId, releaseId },
    actorId: input.userId,
  });
  return { ok: true, approvers: set.approvers.length, selfApproval: set.selfApproval, expiresAt: expiresAt.toISOString() };
}

export type DecideAdditionResult =
  | { ok: true; status: 'REJECTED'; selfApproved: boolean }
  | { ok: true; status: 'APPROVED'; selfApproved: boolean; live: true; liveUrl: string | null }
  | { ok: true; status: 'APPROVED'; selfApproved: boolean; live: false; held: string }
  | { ok: false; status: 403 | 404 | 409 | 410; error: string; reason?: string };

/**
 * An approver's decision on an addition's approval request, carried out.
 * Called by the approve route when the release's request is an addition's.
 */
export async function decideAddition(input: {
  orgId: string;
  websiteId: string;
  releaseId: string;
  userId: string;
  decision: 'approve' | 'reject';
  note?: string | null;
  now?: Date;
}): Promise<DecideAdditionResult> {
  const now = input.now ?? new Date();
  const approval = await prisma.releaseApproval.findUnique({ where: { releaseId: input.releaseId } });
  if (!approval || approval.source !== 'ADDITION' || approval.websiteId !== input.websiteId || approval.organizationId !== input.orgId || !approval.additionRequestId) {
    return { ok: false, status: 404, error: 'There is no approval request for this release' };
  }
  const request = await prisma.additionRequest.findFirst({ where: { id: approval.additionRequestId, websiteId: input.websiteId } });
  if (!request) return { ok: false, status: 404, error: 'There is no approval request for this release' };
  const may = await mayDecide(input.orgId, input.userId, request.requestedById, askedOthers(request.fit));
  if (!may.ok) return { ok: false, status: 403, error: may.error };
  if (approval.status !== 'PENDING') return { ok: false, status: 409, error: `This request is already ${approval.status.toLowerCase()}` };
  if (approval.expiresAt <= now) return { ok: false, status: 410, error: 'This request has expired' };
  if (request.status !== 'AWAITING_APPROVAL' || request.previewReleaseId !== input.releaseId) {
    return { ok: false, status: 409, error: 'This addition changed meanwhile. Reload it.' };
  }
  // Decided on the live site it was made on, never on an older picture of it.
  const site = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { liveReleaseId: true } });
  if (site?.liveReleaseId !== request.baseReleaseId) {
    await reconcileStale(input.websiteId);
    return { ok: false, status: 409, error: 'The live site changed after this preview was made, so a fresh preview is being prepared. Decide on that one.', reason: 'addition_stale' };
  }

  const status = input.decision === 'approve' ? ('APPROVED' as const) : ('REJECTED' as const);
  const selfApproved = input.userId === request.requestedById;
  const note = input.note?.trim().slice(0, 500) || null;
  // The approval and the request move together, or neither does.
  const closed = await prisma.$transaction(async (tx) => {
    const a = await tx.releaseApproval.updateMany({ where: { id: approval.id, status: 'PENDING' }, data: { status, decidedBy: input.userId, decidedAt: now, note } });
    if (a.count !== 1) return false;
    const r = await tx.additionRequest.updateMany({
      where: { id: request.id, websiteId: input.websiteId, status: 'AWAITING_APPROVAL', previewReleaseId: input.releaseId, baseReleaseId: request.baseReleaseId },
      data: { status },
    });
    if (r.count !== 1) throw new DecisionRace();
    if (status === 'APPROVED') {
      await tx.siteRelease.updateMany({ where: { id: input.releaseId, websiteId: input.websiteId }, data: { approvedBy: input.userId, approvedAt: now } });
    } else {
      await tx.siteRelease.updateMany({ where: { id: input.releaseId, websiteId: input.websiteId, status: 'READY' }, data: { status: 'REJECTED' } });
    }
    return true;
  }).catch((error: unknown) => {
    if (error instanceof DecisionRace) return false;
    throw error;
  });
  if (!closed) return { ok: false, status: 409, error: 'Someone else decided first, or the addition changed. Reload it.' };
  additionChanged(request.id, input.websiteId);

  const link = await siteAndLink(input.websiteId);
  const name = link?.site.name ?? 'your site';
  const path = requestPath(input.orgId, input.websiteId, request.id);
  const requester = await requesterRecipient(input.orgId, request.requestedById);

  if (status === 'REJECTED') {
    await tell({
      type: NotificationEventType.ADDITION_UPDATED,
      orgId: input.orgId,
      recipients: requester,
      title: `Not approved: ${request.title}`,
      body: `An approver decided “${request.title}” should not go live on ${name}.${note ? ` Their note: ${note}` : ''} You can ask again with changes.`,
      pushBody: `An approver decided “${request.title}” should not go live on ${name}.${note ? ' Open the request to read their note.' : ''} You can ask again with changes.`,
      path,
      actionText: 'See the request',
      data: { additionId: request.id, websiteId: input.websiteId },
      actorId: input.userId,
    });
    return { ok: true, status: 'REJECTED', selfApproved };
  }

  // D1: the approval is the person a denied `auto_publish` asks for, so it publishes now, unless
  // publishing itself is held (denied, the org suspended, the policy engine unreadable) or the
  // org publishes approved changes by hand.
  const [auto, setting] = await Promise.all([autoPublishDecision(input.orgId), publishWhenApproved(input.orgId)]);
  const blocked = !auto.allowed && !auto.approvable;
  if (blocked || !setting) {
    const held = blocked ? auto.reason : 'Your organization publishes approved changes by hand';
    // Those who can put it live hear of it (the requester among them is told below).
    const publishers = (await publishersFor(input.orgId)).filter((p) => p.userId !== request.requestedById);
    await tell({
      type: NotificationEventType.ADDITION_UPDATED,
      orgId: input.orgId,
      recipients: publishers,
      title: `Approved, ready to put live: ${request.title}`,
      body: `A site addition to ${name} was approved and waits for someone who may publish. It lapses in 14 days if nobody puts it live.`,
      path,
      actionText: 'Put it live',
      data: { additionId: request.id, websiteId: input.websiteId },
      actorId: input.userId,
    });
    await tell({
      type: NotificationEventType.ADDITION_UPDATED,
      orgId: input.orgId,
      recipients: requester,
      title: `Approved: ${request.title}`,
      body: `“${request.title}” was approved. It goes live when someone who may publish ${name} puts it live.`,
      path,
      actionText: 'See the request',
      data: { additionId: request.id, websiteId: input.websiteId },
      actorId: input.userId,
    });
    return { ok: true, status: 'APPROVED', selfApproved, live: false, held };
  }
  const published = await publishAddition({ orgId: input.orgId, websiteId: input.websiteId, releaseId: input.releaseId, userId: input.userId });
  if (!published.ok) return { ok: true, status: 'APPROVED', selfApproved, live: false, held: published.error };
  return { ok: true, status: 'APPROVED', selfApproved, live: true, liveUrl: published.liveUrl };
}

class DecisionRace extends Error {}

/**
 * Puts an APPROVED addition's release live (site-publish.ts checks the
 * approval and the base release in the swap), then keeps the draft in step
 * and tells the requester. Used on approval and by the publish route.
 */
export async function publishAddition(input: { orgId: string; websiteId: string; releaseId: string; userId: string }): Promise<{ ok: true; liveUrl: string | null } | { ok: false; status: number; error: string }> {
  const link = await siteAndLink(input.websiteId);
  if (!link) return { ok: false, status: 404, error: 'Not found' };
  // B14: never on the Free plan.
  const free = await publishRefusal(input.orgId);
  if (free) return { ok: false, status: free.status, error: free.error };
  const result = await publishWebsite(link.site, input.userId, { releaseId: input.releaseId });
  if (!result.ok) {
    if (result.reason === 'addition_stale') await reconcileStale(input.websiteId);
    return { ok: false, status: result.status, error: result.error };
  }
  if (result.additionWentLive) await afterAdditionLive({ orgId: input.orgId, websiteId: input.websiteId, releaseId: input.releaseId, userId: input.userId, liveUrl: link.liveUrl, siteName: link.site.name });
  return { ok: true, liveUrl: link.liveUrl };
}

type DraftSection = { id?: string } & Record<string, unknown>;

/**
 * Once an addition is live: the editor's draft gets the same section, so the
 * next publish from the draft keeps it, and the requester hears it is live.
 * Called after any publish of an addition's release; safe to call twice.
 */
export async function afterAdditionLive(input: { orgId: string; websiteId: string; releaseId: string; userId: string; liveUrl?: string; siteName?: string }): Promise<void> {
  const request = await prisma.additionRequest.findFirst({ where: { previewReleaseId: input.releaseId, websiteId: input.websiteId, status: 'LIVE' } });
  if (!request) return;
  // Announced before the draft work and the notifications below, so open pages hear at once.
  additionChanged(request.id, input.websiteId);
  const fit = (request.fit ?? {}) as { sectionId?: string };
  let skipped: string | null = null;
  let draftNote = '';
  try {
    if (fit.sectionId) {
      skipped = request.newPage
        ? await addPageToDraft(input.websiteId, input.releaseId, request.pageSlug, fit.sectionId)
        : await addToDraft(input.websiteId, input.releaseId, request.pageSlug, fit.sectionId);
      // PUSH-12: the draft's pages changed (a new page joins the site's pages list).
      if (!skipped) publishSoon(topics.site(input.websiteId).pages);
      // Publishing the draft without it then asks first (site-publish.ts, drops_additions).
      if (skipped) logger.warn('A live site addition was not added to the draft', 'provisioning', { additionId: request.id, reason: skipped });
      // ADD-18: a new page left out of the draft is said so to the requester, with why, so the editor's next publish is no surprise.
      if (skipped && request.newPage) draftNote = ` It is not in the editor’s draft yet, because ${skipped}; publishing from the editor will ask before leaving it out.`;
    }
  } catch (error) {
    logger.warn('Could not add a live site addition to the draft', 'provisioning', { additionId: request.id, error: error instanceof Error ? error.message : String(error) });
  }
  const link = input.liveUrl && input.siteName ? { liveUrl: input.liveUrl, name: input.siteName } : await siteAndLink(input.websiteId).then((l) => (l ? { liveUrl: l.liveUrl, name: l.site.name } : null));
  const page = request.pageSlug ? `/${request.pageSlug}` : '';
  await tell({
    type: NotificationEventType.ADDITION_LIVE,
    orgId: input.orgId,
    recipients: await requesterRecipient(input.orgId, request.requestedById),
    title: `Live: ${request.title}`,
    body: `“${request.title}” is on ${link?.name ?? 'your site'} now.${link ? ` See it at ${link.liveUrl}${page}.` : ''}${draftNote}`,
    path: requestPath(input.orgId, input.websiteId, request.id),
    actionText: 'See the request',
    data: { additionId: request.id, websiteId: input.websiteId, liveUrl: link ? `${link.liveUrl}${page}` : null },
    actorId: input.userId,
  });
}

/**
 * Copies the section, exactly as it went live (its background included),
 * from the live release into the draft page, once: after the same neighbour
 * when the draft has it, else at the same position. Returns why it did not,
 * if it did not.
 */
async function addToDraft(websiteId: string, releaseId: string, pageSlug: string, sectionId: string): Promise<string | null> {
  const release = await prisma.siteRelease.findFirst({ where: { id: releaseId, websiteId }, select: { spec: true } });
  const livePage = ((release?.spec as { pages?: Array<{ slug: string; sections?: DraftSection[] }> } | null)?.pages ?? []).find((p) => p.slug === pageSlug);
  const at = livePage?.sections?.findIndex((x) => x?.id === sectionId) ?? -1;
  if (!livePage?.sections || at < 0) return 'the section is not in the live release';
  const section = livePage.sections[at];
  const neighbour = at > 0 ? livePage.sections[at - 1]?.id : undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const page = await prisma.page.findFirst({ where: { websiteId, path: `/${pageSlug}` }, select: { id: true, content: true, updatedAt: true } });
    if (!page) return 'the draft has no page at this address (renamed or removed)';
    const content = (page.content ?? {}) as { sections?: DraftSection[] };
    const sections = Array.isArray(content.sections) ? content.sections : [];
    if (sections.some((x) => x?.id === sectionId)) return null;
    if (sections.length >= 16) return 'the draft page is full';
    const after = neighbour ? sections.findIndex((x) => x?.id === neighbour) : -1;
    const place = after >= 0 ? after + 1 : at === 0 ? 0 : Math.min(at, sections.length);
    const next = [...sections.slice(0, place), section, ...sections.slice(place)];
    // Only over the draft as read: an editor save that landed meanwhile wins, and this tries again.
    const saved = await prisma.page.updateMany({ where: { id: page.id, updatedAt: page.updatedAt }, data: { content: { ...content, sections: next } as object } });
    if (saved.count === 1) return null;
  }
  return 'the draft kept changing';
}

type LivePage = { slug: string; title: string; description?: string; navLabel?: string; hideFromNav?: boolean; sections?: DraftSection[] };

/**
 * ADD-18: a new page that went live joins the editor's draft as a page of its
 * own, exactly as it went live, once. A draft that meanwhile made a page at the
 * same address keeps it: publishing that draft then asks first (drops_additions).
 */
async function addPageToDraft(websiteId: string, releaseId: string, pageSlug: string, sectionId: string): Promise<string | null> {
  const release = await prisma.siteRelease.findFirst({ where: { id: releaseId, websiteId }, select: { spec: true } });
  const livePage = ((release?.spec as { pages?: LivePage[] } | null)?.pages ?? []).find((p) => p.slug === pageSlug);
  if (!livePage?.sections?.some((x) => x?.id === sectionId)) return 'the page is not in the version that went live';
  const [site, draftPages] = await Promise.all([
    prisma.website.findUnique({ where: { id: websiteId }, select: { siteDraft: true } }),
    prisma.page.findMany({ where: { websiteId }, select: { path: true, title: true, content: true } }),
  ]);
  // The draft reads a page's address as its path without slashes (assembleSpecInput), so "water" and "/water/" are one page.
  const existing = draftPages.find((p) => pathToSlug(p.path) === pageSlug);
  if (existing) {
    const sections = ((existing.content ?? {}) as { sections?: DraftSection[] }).sections;
    return Array.isArray(sections) && sections.some((x) => x?.id === sectionId) ? null : `the draft already has its own page at /${pageSlug}`;
  }
  // The draft has its own pages and menu, which may differ from the live site's: it must still publish afterwards.
  if (draftPages.length >= ADDITION_LIMITS.pagesPerSite) return `the draft already has ${ADDITION_LIMITS.pagesPerSite} pages, the most a site can`;
  const content = (c: unknown) => (c && typeof c === 'object' ? (c as { navLabel?: unknown; hideFromNav?: unknown }) : {});
  const nav = ((site?.siteDraft as { chrome?: { header?: { nav?: unknown } } } | null)?.chrome?.header?.nav ?? []) as Array<{ label: string; href: string }>;
  let draftMenuFull = false;
  try {
    const items = siteNav({
      pages: draftPages.map((p) => ({
        slug: pathToSlug(p.path),
        title: p.title,
        ...(typeof content(p.content).navLabel === 'string' ? { navLabel: content(p.content).navLabel as string } : {}),
        ...(content(p.content).hideFromNav === true ? { hideFromNav: true } : {}),
        sections: [],
      })),
      chrome: { header: { nav: Array.isArray(nav) ? nav : [] } },
    } as unknown as Pick<SiteSpec, 'pages' | 'chrome'>);
    draftMenuFull = items.length >= NAV_MAX_ITEMS;
  } catch {
    draftMenuFull = true;
  }
  const hideFromNav = livePage.hideFromNav === true || draftMenuFull;
  try {
    await prisma.page.create({
      data: {
        websiteId,
        path: `/${pageSlug}`,
        title: livePage.title,
        content: {
          sections: livePage.sections,
          ...(livePage.navLabel && !hideFromNav ? { navLabel: livePage.navLabel } : {}),
          ...(hideFromNav ? { hideFromNav: true } : {}),
        } as object,
        seo: livePage.description ? { description: livePage.description } : {},
      },
    });
    return null;
  } catch (error) {
    // Made by an editor's save at the same moment: that page wins.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return `the draft already has its own page at /${pageSlug}`;
    throw error;
  }
}

/** Hourly (hygiene): reminders, expiry, and fits whose run died. */
export async function sweepAdditions(opts: { now?: Date } = {}): Promise<Record<string, number>> {
  const now = opts.now ?? new Date();
  const out = { reminded: 0, expired: 0, heldExpired: 0, stuckFits: 0 };

  const due = await prisma.releaseApproval.findMany({
    where: { source: 'ADDITION', status: 'PENDING', remindedAt: null, requestedAt: { lte: new Date(now.getTime() - APPROVAL_REMIND_AFTER_MS) }, expiresAt: { gt: now } },
    select: { id: true, organizationId: true, websiteId: true, releaseId: true, additionRequestId: true, requestedBy: true },
    take: 100,
  });
  for (const a of due) {
    // A suspended organization's approvers are not nagged; its requests still expire.
    if (!(await isOrgAccessible(a.organizationId).catch(() => false))) continue;
    const marked = await prisma.releaseApproval.updateMany({ where: { id: a.id, status: 'PENDING', remindedAt: null }, data: { remindedAt: now } });
    if (marked.count !== 1 || !a.additionRequestId) continue;
    const request = await prisma.additionRequest.findFirst({ where: { id: a.additionRequestId, websiteId: a.websiteId }, select: { id: true, title: true, requestedById: true } });
    if (!request) continue;
    const set = await additionApprovers(a.organizationId, request.requestedById);
    if (!set.ok) continue;
    await tell({
      type: NotificationEventType.ADDITION_APPROVAL_REQUESTED,
      orgId: a.organizationId,
      recipients: set.approvers,
      title: `Reminder: “${request.title}” is waiting for approval`,
      body: `A site addition has waited two days for an approver. It expires in five days if nobody decides.`,
      path: requestPath(a.organizationId, a.websiteId, request.id),
      actionText: 'Review the addition',
      data: { additionId: request.id, websiteId: a.websiteId, releaseId: a.releaseId, reminder: true },
    });
    out.reminded += 1;
  }

  const lapsed = await prisma.releaseApproval.findMany({
    where: { source: 'ADDITION', status: 'PENDING', expiresAt: { lte: now } },
    select: { id: true, organizationId: true, websiteId: true, additionRequestId: true },
    take: 100,
  });
  for (const a of lapsed) {
    const done = await prisma
      .$transaction(async (tx) => {
        const closed = await tx.releaseApproval.updateMany({ where: { id: a.id, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: now } });
        if (closed.count !== 1) return null;
        if (!a.additionRequestId) return null;
        await tx.additionRequest.updateMany({ where: { id: a.additionRequestId, websiteId: a.websiteId, status: 'AWAITING_APPROVAL' }, data: { status: 'EXPIRED' } });
        return tx.additionRequest.findFirst({ where: { id: a.additionRequestId, websiteId: a.websiteId }, select: { id: true, title: true, requestedById: true } });
      });
    if (!done) continue;
    additionChanged(done.id, a.websiteId);
    out.expired += 1;
    await tell({
      type: NotificationEventType.ADDITION_UPDATED,
      orgId: a.organizationId,
      recipients: await requesterRecipient(a.organizationId, done.requestedById),
      title: `Expired: ${done.title}`,
      body: `Nobody decided on “${done.title}” within 7 days, so it will not go live. You can ask again.`,
      path: requestPath(a.organizationId, a.websiteId, done.id),
      actionText: 'See the request',
      data: { additionId: done.id, websiteId: a.websiteId },
    });
  }

  // An approval held for a person to publish lapses: the live site has likely moved on, and a
  // months-old approval should not be put live by surprise.
  const heldRows = await prisma.releaseApproval.findMany({
    where: { source: 'ADDITION', status: 'APPROVED', decidedAt: { lte: new Date(now.getTime() - HELD_APPROVAL_EXPIRES_AFTER_MS) }, additionRequest: { status: 'APPROVED' } },
    select: { organizationId: true, websiteId: true, additionRequestId: true },
    take: 100,
  });
  for (const h of heldRows) {
    if (!h.additionRequestId) continue;
    const moved = await prisma.additionRequest.updateMany({ where: { id: h.additionRequestId, websiteId: h.websiteId, status: 'APPROVED' }, data: { status: 'EXPIRED' } });
    if (moved.count !== 1) continue;
    additionChanged(h.additionRequestId, h.websiteId);
    out.heldExpired += 1;
    const r = await prisma.additionRequest.findFirst({ where: { id: h.additionRequestId, websiteId: h.websiteId }, select: { id: true, title: true, requestedById: true } });
    if (!r) continue;
    await tell({
      type: NotificationEventType.ADDITION_UPDATED,
      orgId: h.organizationId,
      recipients: await requesterRecipient(h.organizationId, r.requestedById),
      title: `Expired: ${r.title}`,
      body: `“${r.title}” was approved but nobody put it live within 14 days, so it lapsed. You can ask again.`,
      path: requestPath(h.organizationId, h.websiteId, r.id),
      actionText: 'See the request',
      data: { additionId: r.id, websiteId: h.websiteId },
    });
  }

  // A fit whose run died (a deploy, a crash past its retries) would otherwise say "being prepared" for ever.
  const stuck = await prisma.additionRequest.findMany({
    where: { status: 'FITTING', updatedAt: { lt: new Date(now.getTime() - 2 * 60 * 60 * 1000) } },
    select: { id: true, buildJobId: true, websiteId: true },
    take: 100,
  });
  for (const r of stuck) {
    const moved = await prisma.additionRequest.updateMany({
      where: { id: r.id, status: 'FITTING', buildJobId: r.buildJobId },
      data: { status: 'FIT_FAILED', fitAttempts: { increment: 1 }, fit: { kind: 'failed', error: 'The fit did not finish within two hours', summary: 'The preview could not be prepared automatically. Platform staff have been told and will follow up.' } },
    });
    if (moved.count !== 1) continue;
    if (r.buildJobId) {
      await prisma.buildJob.updateMany({ where: { id: r.buildJobId, websiteId: r.websiteId, status: { in: ['PENDING', 'IN_PROGRESS'] } }, data: { status: 'FAILED', completedAt: now, error: 'Timed out' } });
    }
    // After the job is failed too: the jobs list hears both.
    additionChanged(r.id, r.websiteId);
    await tellStaff(r.id, 'fit_failed');
    out.stuckFits += 1;
  }
  return out;
}

export type ApprovalContext = {
  /** The open or last approval request of the current preview, if any. */
  approval: { status: string; requestedAt: string; expiresAt: string; decidedAt: string | null; note: string | null; decidedBy: string | null } | null;
  /** Whether this user may approve or reject it now (A2). */
  canDecide: boolean;
  /** Whether this user may put an approved addition live by hand. */
  canPublish: boolean;
  /** For the requester of a ready preview: who would decide, or why nobody can. */
  approvers: { selfApproval: boolean; count: number } | { blocked: string } | null;
  /** The page on the live site, once the addition is live. */
  liveUrl: string | null;
  /** For approvers: the review asked for a human look at the wording. */
  reviewFlagged: boolean | null;
};

/** What the request page needs to offer the next step to this user. */
export async function approvalContext(input: {
  orgId: string;
  websiteId: string;
  userId: string;
  request: { id: string; status: string; requestedById: string; previewReleaseId: string | null; pageSlug: string; fit: unknown };
}): Promise<ApprovalContext> {
  const { request } = input;
  const row = request.previewReleaseId
    ? await prisma.releaseApproval.findFirst({ where: { releaseId: request.previewReleaseId, websiteId: input.websiteId, source: 'ADDITION', additionRequestId: request.id } })
    : null;
  const approver = await canApprove(input.orgId, input.userId);
  let decidedBy: string | null = null;
  if (row?.decidedBy) {
    const u = await prisma.user.findUnique({ where: { id: row.decidedBy }, select: { name: true, email: true } });
    decidedBy = u?.name ?? 'An approver';
  }
  const canDecide = request.status === 'AWAITING_APPROVAL' && row?.status === 'PENDING' && approver && (await mayDecide(input.orgId, input.userId, request.requestedById, askedOthers(request.fit))).ok;
  const canPublish = request.status === 'APPROVED' && (await checkMemberPermission(input.orgId, input.userId, 'websites', 'publish').catch(() => false));
  let approvers: ApprovalContext['approvers'] = null;
  if (request.status === 'PREVIEW_READY' && request.requestedById === input.userId) {
    const set = await additionApprovers(input.orgId, input.userId);
    approvers = set.ok ? { selfApproval: set.selfApproval, count: set.approvers.length } : { blocked: set.message };
  }
  let liveUrl: string | null = null;
  if (request.status === 'LIVE') {
    const link = await siteAndLink(input.websiteId);
    liveUrl = link ? `${link.liveUrl}${request.pageSlug ? `/${request.pageSlug}` : ''}` : null;
  }
  const fit = (request.fit ?? {}) as { flagged?: boolean };
  return {
    approval: row
      ? { status: row.status, requestedAt: row.requestedAt.toISOString(), expiresAt: row.expiresAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null, note: row.note, decidedBy }
      : null,
    canDecide: !!canDecide,
    canPublish: !!canPublish,
    approvers,
    liveUrl,
    reviewFlagged: approver ? fit.flagged === true : null,
  };
}

/**
 * ADD-23: a withdrawn request is told to whoever was waiting on it: the
 * approvers asked to decide on it (or holding it for a publisher), and the
 * requester when someone else withdrew it. Never to the one who withdrew it.
 */
export async function tellWithdrawn(input: {
  orgId: string;
  websiteId: string;
  request: { id: string; title: string; requestedById: string };
  from: string;
  actorId: string;
}): Promise<void> {
  const link = await siteAndLink(input.websiteId);
  const name = link?.site.name ?? 'your site';
  const path = requestPath(input.orgId, input.websiteId, input.request.id);
  const data = { additionId: input.request.id, websiteId: input.websiteId };
  if (input.from === 'AWAITING_APPROVAL' || input.from === 'APPROVED') {
    const approvers = (await approversFor(input.orgId)).filter((a) => a.userId !== input.actorId);
    await tell({
      type: NotificationEventType.ADDITION_UPDATED,
      orgId: input.orgId,
      recipients: approvers,
      title: `Withdrawn: ${input.request.title}`,
      body: `“${input.request.title}” was withdrawn, so it won’t go live on ${name}. Nothing is left to decide or publish.`,
      path,
      actionText: 'See the request',
      data,
      actorId: input.actorId,
    });
  }
  if (input.actorId !== input.request.requestedById) {
    await tell({
      type: NotificationEventType.ADDITION_UPDATED,
      orgId: input.orgId,
      recipients: await requesterRecipient(input.orgId, input.request.requestedById),
      title: `Withdrawn: ${input.request.title}`,
      body: `An approver withdrew “${input.request.title}”, so it won’t go live on ${name}. You can make a new request.`,
      path,
      actionText: 'See the request',
      data,
      actorId: input.actorId,
    });
  }
}
