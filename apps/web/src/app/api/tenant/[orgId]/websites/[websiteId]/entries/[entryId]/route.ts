import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { ENTRY_FEATURES, isEntryFeature, type EntryFeature } from '@campaignsites/site-spec';
import { revalidateLiveFeed } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { allowedStatuses, checkStaffEntry, isOffset, isStaffFeature } from '@/lib/entries';
import { logger } from '@/lib/logger';
import { authorizeWebsiteRequest, type WebsitePermission } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; entryId: string } };

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g;

/**
 * PW-220: act on one engagement-pack entry.
 *   PATCH { status?, reply?, data?, tzOffset? }
 *
 *   - visitor entries: approve or hide (moderated kinds), discard or restore
 *     (kept-private kinds). Needs websites:moderate: it changes what the
 *     public page shows or counts.
 *   - questions: `reply` is the published answer; one is required to approve.
 *   - staff entries: edit `data`, remove (REJECTED) or restore. websites:update.
 *
 * Writes are conditional on the row as read, so two people acting at once
 * cannot both win (409). A change the public can see drops the feature's
 * feed tag; one that hides something drops it immediately. Every change is
 * audited. An entry of another website is a 404.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  let body: { status?: unknown; reply?: unknown; data?: unknown; tzOffset?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // Look the entry up only after the caller may see this website at all.
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  const websiteId = access.website!.id;

  const current = await prisma.capabilityEntry.findFirst({
    where: { id: params.entryId, websiteId: access.website!.id },
    select: { id: true, feature: true, status: true, reply: true, data: true, updatedAt: true },
  });
  if (!current || !isEntryFeature(current.feature)) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
  const feature: EntryFeature = current.feature;
  const def = ENTRY_FEATURES[feature];
  const staff = isStaffFeature(feature);

  const permission: WebsitePermission = staff ? { resource: 'websites', action: 'update' } : { resource: 'websites', action: 'moderate' };
  const acting = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission });
  if (!acting.ok) return acting.response;

  const update: Prisma.CapabilityEntryUpdateManyMutationInput = {};
  const changes: string[] = [];

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !(allowedStatuses(feature) as readonly string[]).includes(body.status)) {
      return NextResponse.json({ error: `status must be one of ${allowedStatuses(feature).join(', ')}` }, { status: 400 });
    }
    if (body.status !== current.status) {
      update.status = body.status as (typeof update)['status'];
      changes.push('status');
    }
  }

  if (body.reply !== undefined) {
    if (!('reply' in def)) return NextResponse.json({ error: 'This kind of entry takes no reply' }, { status: 400 });
    if (body.reply !== null && typeof body.reply !== 'string') return NextResponse.json({ error: 'reply must be text' }, { status: 400 });
    const reply = typeof body.reply === 'string' ? body.reply.replace(CONTROL, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
    if (reply.length > def.reply.max) return NextResponse.json({ error: `Keep the answer under ${def.reply.max} characters` }, { status: 400 });
    if ((reply || null) !== current.reply) {
      update.reply = reply || null;
      changes.push('reply');
    }
  }

  if (body.data !== undefined) {
    if (!staff) return NextResponse.json({ error: 'What visitors sent cannot be edited' }, { status: 400 });
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) return NextResponse.json({ error: 'data must be an object' }, { status: 400 });
    if (!isOffset(body.tzOffset)) return NextResponse.json({ error: 'tzOffset must be the author’s UTC offset in minutes' }, { status: 400 });
    const keepPosted = (current.data as Record<string, string>).postedAt;
    const checked = checkStaffEntry(feature, body.data as Record<string, unknown>, body.tzOffset, { postedAt: keepPosted });
    if (!checked.ok) return NextResponse.json({ error: 'Check the form', issues: checked.issues }, { status: 400 });
    update.data = checked.data as Prisma.InputJsonValue;
    update.startsAt = checked.startsAt;
    changes.push('data');
  }

  if (!changes.length) return NextResponse.json({ id: current.id, changed: false });

  // An answer is published with its question, so a question goes public only with one.
  const nextStatus = update.status ?? current.status;
  const nextReply = 'reply' in update ? update.reply : current.reply;
  if (feature === 'askCandidate' && nextStatus === 'APPROVED' && !nextReply) {
    return NextResponse.json({ error: 'Write an answer before publishing this question' }, { status: 400 });
  }

  try {
    if (update.status) {
      update.reviewedAt = new Date();
      update.reviewedById = acting.userId;
    }
    const written = await prisma.capabilityEntry.updateMany({ where: { id: current.id, websiteId, updatedAt: current.updatedAt }, data: update });
    if (written.count === 0) return NextResponse.json({ error: 'Someone else just changed this entry. Reload and try again.' }, { status: 409 });

    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: acting.userId,
      action: 'website.entries.update',
      extra: { websiteId, feature, entryId: current.id, changes, from: current.status, to: nextStatus },
    });

    // Refresh the page when what it shows (or counts) changed.
    let refreshed = true;
    const feed = 'feed' in def ? def.feed : undefined;
    const wasPublic = current.status === 'APPROVED';
    const isPublic = nextStatus === 'APPROVED';
    // Any status change can move a count (a discarded signature, a restored vote).
    if (feed && (wasPublic || isPublic || changes.includes('status'))) {
      refreshed = await revalidateLiveFeed(websiteId, feed, { immediate: (wasPublic && !isPublic) || (isPublic && changes.includes('data')) });
      if (!refreshed) logger.warn('Could not refresh a live feed on the live site', 'render', { websiteId, feed, entryId: current.id });
    }
    publishSoon(topics.site(websiteId).activity);
    return NextResponse.json({ id: current.id, status: nextStatus, changed: true, refreshed });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
