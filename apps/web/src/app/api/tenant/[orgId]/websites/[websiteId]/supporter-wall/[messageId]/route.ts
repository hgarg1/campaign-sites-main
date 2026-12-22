import { NextRequest, NextResponse } from 'next/server';
import { revalidateLiveFeed } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { isModerationStatus } from '@/lib/supporter-wall';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; messageId: string } };

/**
 * PW-219: approve or hide one supporter-wall message.
 *   PATCH { status: 'APPROVED' | 'REJECTED' }
 *
 * A change that shows or hides a message drops the site's `supporterWall`
 * feed tag, so the live page updates without a publish. Hiding drops it
 * immediately: the next visitor must not see the message. Every decision is
 * audited. A message of another website (or another org) is a 404.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'moderate' } });
  if (!access.ok) return access.response;

  let body: { status?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!isModerationStatus(body.status)) return NextResponse.json({ error: 'status must be APPROVED or REJECTED' }, { status: 400 });
  const to = body.status;
  const websiteId = access.website!.id;

  try {
    const current = await prisma.supporterMessage.findFirst({ where: { id: params.messageId, websiteId: access.website!.id }, select: { id: true, status: true } });
    if (!current) return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    if (current.status === to) return NextResponse.json({ id: current.id, status: to, changed: false });

    // Conditional on the status read, so two moderators cannot both "win".
    const updated = await prisma.supporterMessage.updateMany({
      where: { id: params.messageId, websiteId: access.website!.id, status: current.status },
      data: { status: to, reviewedAt: new Date(), reviewedById: access.userId },
    });
    if (updated.count === 0) return NextResponse.json({ error: 'Someone else just moderated this message. Reload and try again.' }, { status: 409 });

    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: access.userId,
      action: 'website.supporter_wall.moderate',
      extra: { websiteId, messageId: current.id, from: current.status, to },
    });

    let refreshed = true;
    if (current.status === 'APPROVED' || to === 'APPROVED') {
      refreshed = await revalidateLiveFeed(websiteId, 'supporterWall', { immediate: to !== 'APPROVED' });
      if (!refreshed) logger.warn('Could not refresh the supporter wall on the live site', 'render', { websiteId, messageId: current.id });
    }
    publishSoon(topics.site(websiteId).wall);
    return NextResponse.json({ id: current.id, status: to, changed: true, refreshed });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
