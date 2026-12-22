import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { ASSET_SELECT, MediaRejected } from '@/lib/site-media';
import { cutoutInput, cutoutProvider, CutoutUnavailable, MAX_CUTOUTS_PER_SITE, processCutout } from '@/lib/cutout';
import { entitlements, requireFeature, requireLimit, requirePaidStanding } from '@/lib/billing/entitlements';
import { countStorageBytes, refusalResponse, withinLimit } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; assetId: string } };

/**
 * PW-242: a cut-out of a photo of a person, its background removed (see
 * lib/cutout.ts). The cut-out is a new image of kind `cutout` beside the
 * original, which is never changed. Off until a provider is configured.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;
  const provider = cutoutProvider();
  if (!provider) return NextResponse.json({ error: 'Background removal is not set up for this platform' }, { status: 501 });

  const websiteId = access.website!.id;
  const source = await prisma.siteAsset.findFirst({
    where: { id: params.assetId, websiteId: access.website!.id },
    select: { id: true, kind: true, alt: true, data: true, sizeBytes: true },
  });
  if (!source) return NextResponse.json({ error: 'No such image' }, { status: 404 });
  if (source.kind !== 'portrait' && source.kind !== 'square' && source.kind !== 'landscape') {
    return NextResponse.json({ error: 'Only a photo of a person can be cut out' }, { status: 422 });
  }
  const count = await prisma.siteAsset.count({ where: { websiteId, kind: 'cutout' } });
  if (count >= MAX_CUTOUTS_PER_SITE) {
    return NextResponse.json({ error: `This site already has ${MAX_CUTOUTS_PER_SITE} cut-outs. Delete one first.` }, { status: 409 });
  }

  // BILL-7: a cut-out is paid work (the provider charges for it) and a plan feature, and it is stored media.
  // Storage without room for a cut-out the size of its photo is refused before the provider is paid;
  // the exact size is checked with the insert.
  const ent = await entitlements(params.orgId);
  const refused =
    (await requirePaidStanding(ent, 'photo cut-out')) ??
    (await requireFeature(ent, 'photoCutouts')) ??
    (ent.limits.storageBytes === null ? null : await requireLimit(ent, 'storageBytes', await countStorageBytes(params.orgId)(prisma), Math.max(1, source.sizeBytes)));
  if (refused) return refusalResponse(refused);

  try {
    const cut = await processCutout(await provider.removeBackground(await cutoutInput(source.data)));
    const stored = await withinLimit(
      params.orgId,
      { limit: 'storageBytes', used: countStorageBytes(params.orgId), adding: cut.sizeBytes },
      (tx) =>
        tx.siteAsset.create({
          data: {
            websiteId,
            organizationId: params.orgId,
            kind: 'cutout',
            alt: source.alt,
            mimeType: 'image/webp',
            width: cut.width,
            height: cut.height,
            hasAlpha: true,
            sizeBytes: cut.sizeBytes,
            sha256: createHash('sha256').update(cut.data).digest('hex'),
            data: cut.data,
            createdById: access.userId,
          },
          select: ASSET_SELECT,
        }),
      { ent },
    );
    if (!stored.ok) return refusalResponse(stored);
    const asset = stored.value;
    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: access.userId,
      action: 'website.media.cutout',
      extra: { websiteId, assetId: asset.id, sourceAssetId: source.id, provider: provider.name },
    });
    // The org's storage use. The media library itself has no live topic.
    publishSoon(topics.org(params.orgId).usage);
    return NextResponse.json({ asset, src: `asset:${asset.id}` }, { status: 201 });
  } catch (e) {
    if (e instanceof CutoutUnavailable) return NextResponse.json({ error: e.message }, { status: 502 });
    if (e instanceof MediaRejected) return NextResponse.json({ error: e.message }, { status: 422 });
    return NextResponse.json({ error: 'The cut-out failed. Try again.' }, { status: 500 });
  }
}
