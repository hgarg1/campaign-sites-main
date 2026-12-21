import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { reconcileStale } from '@/lib/addition-stale';
import { approvalContext } from '@/lib/addition-approval';
import { componentPlan } from '@/lib/billing/gates';
import { AdditionInputError, EDITABLE_STATUSES, additionView, checkAgainstSite, parseAdditionInput, requesters } from '@/lib/additions';
import { additionChanged } from '@/lib/live-publish';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; additionId: string } };

/** GET: one request of this site, to anyone who can read the site. */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    await reconcileStale(access.website!.id);
    const row = await prisma.additionRequest.findFirst({ where: { id: params.additionId, websiteId: access.website!.id } });
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const people = await requesters([row.requestedById], access.website!.organizationId);
    const context = await approvalContext({ orgId: params.orgId, websiteId: access.website!.id, userId: access.userId, request: row });
    // BILL-20: a request that needs a new component says whether the plan includes building one.
    const componentRefusal = row.status === 'NEEDS_COMPONENT' ? ((await componentPlan(access.website!.organizationId).catch(() => null))?.refusal ?? null) : null;
    return NextResponse.json({ addition: additionView(row, people.get(row.requestedById)), ...context, componentRefusal });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * PATCH: the requester changes their draft (the whole request, checked as on
 * create). Once submitted it cannot change; withdraw it and ask again.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
  if (!access.ok) return access.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    const websiteId = access.website!.id;
    const row = await prisma.additionRequest.findFirst({ where: { id: params.additionId, websiteId: access.website!.id } });
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (row.requestedById !== access.userId) return NextResponse.json({ error: 'Only the person who asked can change this request' }, { status: 403 });
    if (!EDITABLE_STATUSES.includes(row.status)) return NextResponse.json({ error: 'A submitted request cannot be changed. Withdraw it and ask again.' }, { status: 409 });
    const input = parseAdditionInput(body);
    await checkAgainstSite(websiteId, input, { selfId: row.id });
    // Conditional on still being a draft, so a submit at the same moment wins cleanly.
    const updated = await prisma.additionRequest.updateMany({
      where: { id: row.id, websiteId, status: 'DRAFT', requestedById: access.userId },
      data: {
        title: input.title,
        pageSlug: input.pageSlug,
        placement: input.placement,
        prompt: input.prompt,
        providedText: input.providedText,
        assetIds: input.assetIds,
        newPage: input.newPage ?? Prisma.DbNull,
      },
    });
    if (updated.count !== 1) return NextResponse.json({ error: 'The request changed while you were editing. Reload it.' }, { status: 409 });
    additionChanged(params.additionId, access.website!.id);
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.update', extra: { websiteId, additionId: row.id } });
    const fresh = await prisma.additionRequest.findFirst({ where: { id: row.id, websiteId } });
    return NextResponse.json({ addition: additionView(fresh!) });
  } catch (e) {
    if (e instanceof AdditionInputError) return NextResponse.json({ error: e.message, field: e.field }, { status: 400 });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** DELETE: the requester discards a draft. Submitted requests are withdrawn instead, so their history stays. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
  if (!access.ok) return access.response;
  try {
    const websiteId = access.website!.id;
    const removed = await prisma.additionRequest.deleteMany({ where: { id: params.additionId, websiteId: access.website!.id, status: 'DRAFT', requestedById: access.userId } });
    if (removed.count !== 1) {
      const row = await prisma.additionRequest.findFirst({ where: { id: params.additionId, websiteId: access.website!.id }, select: { status: true, requestedById: true } });
      if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      if (row.requestedById !== access.userId) return NextResponse.json({ error: 'Only the person who asked can discard this draft' }, { status: 403 });
      return NextResponse.json({ error: 'Only a draft can be discarded. Withdraw a submitted request instead.' }, { status: 409 });
    }
    additionChanged(params.additionId, access.website!.id);
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.withdraw', extra: { websiteId, additionId: params.additionId, discardedDraft: true } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
