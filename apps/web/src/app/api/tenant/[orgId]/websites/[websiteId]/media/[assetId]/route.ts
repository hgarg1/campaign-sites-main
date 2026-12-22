import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { MEDIA_KINDS } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; assetId: string } };

const patch = z.object({ alt: z.string().trim().max(200).optional(), kind: z.enum(MEDIA_KINDS).optional() }).strict();

/** PATCH { alt?, kind? }: the default description and kind used when the image is picked. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;
  const body = patch.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request', issues: body.error.issues }, { status: 400 });
  // live: exempt — an image's default description and kind show only in the editor's media picker, which has no live topic
  const res = await prisma.siteAsset.updateMany({ where: { id: params.assetId, websiteId: access.website!.id }, data: body.data });
  if (res.count !== 1) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

/** DELETE: only while no release uses the image; releases are immutable and may be live. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  let access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  // ADD-7: whoever uploaded a held photo for an addition may remove it again.
  let ownHeldOnly = false;
  if (!access.ok && access.response.status === 403) {
    const asker = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
    if (asker.ok) {
      access = asker;
      ownHeldOnly = true;
    }
  }
  if (!access.ok) return access.response;
  const websiteId = access.website!.id;
  const asset = await prisma.siteAsset.findFirst({
    where: { id: params.assetId, websiteId: access.website!.id, ...(ownHeldOnly && { held: true, createdById: access.userId }) },
    select: { id: true },
  });
  if (!asset) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ref = `asset:${asset.id}`;
  const used = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*)::bigint AS n FROM site_releases WHERE "websiteId" = ${websiteId} AND strpos(spec::text, ${ref}) > 0`;
  if (Number(used[0]?.n ?? 0) > 0) {
    return NextResponse.json({ error: 'A release uses this image, so it is kept. Remove it from the pages instead.' }, { status: 409 });
  }
  await prisma.siteAsset.delete({ where: { id: asset.id } });
  await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.media.delete', extra: { websiteId, assetId: asset.id } });
  publishSoon(topics.org(params.orgId).usage);
  return NextResponse.json({ ok: true });
}
