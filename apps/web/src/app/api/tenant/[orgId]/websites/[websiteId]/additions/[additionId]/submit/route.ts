import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { ADDITION_LIMITS, AdditionInputError, SubmitLimitError, SubmitRaceError, additionView, checkAgainstSite, parseAdditionInput, submitDraft } from '@/lib/additions';
import { startAdditionFit } from '@/lib/addition-fit-runner';
import { entitlements, requirePaidStanding } from '@/lib/billing/entitlements';
import { refusalResponse } from '@/lib/billing/gates';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; additionId: string } };

/**
 * POST: the requester submits their draft. It is checked again against the
 * site as it is now (a page or photo may have gone since it was saved), then
 * the fit starts (ADD-8): the request is turned into a preview made from the
 * catalogue, or a brief for platform staff.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
  if (!access.ok) return access.response;
  try {
    const websiteId = access.website!.id;
    const row = await prisma.additionRequest.findFirst({ where: { id: params.additionId, websiteId: access.website!.id } });
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (row.requestedById !== access.userId) return NextResponse.json({ error: 'Only the person who asked can submit this request' }, { status: 403 });
    if (row.status !== 'DRAFT') return NextResponse.json({ error: 'This request was already submitted' }, { status: 409 });
    // BILL-7: refused up front when the fit would be (Free, or a lapsed plan), so no submit or open slot is spent.
    const lapsed = await requirePaidStanding(await entitlements(params.orgId), 'addition preview');
    if (lapsed) return refusalResponse(lapsed);
    const input = parseAdditionInput(row);
    await checkAgainstSite(websiteId, input, { selfId: row.id });
    // live: published by submitDraft
    await submitDraft(row.id, websiteId, access.userId, new Date(), input.newPage ? { newPageSlug: input.pageSlug } : {});
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.addition.submit', extra: { websiteId, additionId: row.id } });
    await startAdditionFit(row.id);
    const fresh = await prisma.additionRequest.findFirst({ where: { id: row.id, websiteId } });
    return NextResponse.json({ addition: additionView(fresh!) }, { status: 202 });
  } catch (e) {
    if (e instanceof AdditionInputError) return NextResponse.json({ error: e.message, field: e.field }, { status: 400 });
    if (e instanceof SubmitRaceError) return NextResponse.json({ error: 'This request was already submitted' }, { status: 409 });
    if (e instanceof SubmitLimitError) {
      return NextResponse.json({ error: `This site has submitted ${ADDITION_LIMITS.submitsPerDay} requests in the last day. Submit this one tomorrow.` }, { status: 429 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
