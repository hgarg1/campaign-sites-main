import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import {
  ADDITION_LIMITS,
  AdditionInputError,
  CLOSED_STATUSES,
  OpenLimitError,
  additionView,
  checkAgainstSite,
  createDraft,
  parseAdditionInput,
  requesters,
  sitePages,
} from '@/lib/additions';
import { canApprove } from '@/lib/release-approvals';
import { reconcileStale } from '@/lib/addition-stale';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/**
 * GET: the site's addition requests, newest first, with what the caller may
 * do (`canRequest`, `canApprove`), the pages a request can target and the
 * limits the form shows. Every member who can read the site sees them.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    const websiteId = access.website!.id;
    // A preview made on an older live release is never shown as ready (ADD-9).
    await reconcileStale(websiteId);
    const [rows, requester, approver, context] = await Promise.all([
      prisma.additionRequest.findMany({ where: { websiteId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } }),
      canApprove(params.orgId, access.userId),
      sitePages(websiteId),
    ]);
    const people = await requesters(rows.map((r) => r.requestedById), access.website!.organizationId);
    const open = rows.filter((r) => !CLOSED_STATUSES.includes(r.status)).length;
    return NextResponse.json({
      data: rows.map((r) => additionView(r, people.get(r.requestedById))),
      canRequest: requester.ok,
      canApprove: approver,
      userId: access.userId,
      open,
      limits: ADDITION_LIMITS,
      pages: context.pages,
      live: context.live,
      /** ADD-17: the live menu, for a request that asks for a new page. */
      menu: context.menu,
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** POST: a new draft request (A1: `websites:request_addition`). 201 with it; 400 naming the field to fix. */
export async function POST(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
  if (!access.ok) return access.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    const website = access.website!;
    const input = parseAdditionInput(body);
    await checkAgainstSite(website.id, input);
    // live: published by createDraft
    const created = await createDraft({
      organizationId: website.organizationId,
      websiteId: website.id,
      requestedById: access.userId,
      title: input.title,
      pageSlug: input.pageSlug,
      placement: input.placement,
      prompt: input.prompt,
      providedText: input.providedText,
      assetIds: input.assetIds,
      newPage: input.newPage ?? Prisma.DbNull,
    });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.create', extra: { websiteId: website.id, additionId: created.id } });
    return NextResponse.json({ addition: additionView(created) }, { status: 201 });
  } catch (e) {
    if (e instanceof AdditionInputError) return NextResponse.json({ error: e.message, field: e.field }, { status: 400 });
    if (e instanceof OpenLimitError) {
      return NextResponse.json(
        { error: `This site already has ${ADDITION_LIMITS.openPerSite} requests open. Finish or withdraw one first.` },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
