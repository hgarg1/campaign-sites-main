import { NextRequest, NextResponse } from 'next/server';
import { MEDIA_KINDS } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { ASSET_SELECT, MAX_UPLOAD_BYTES, MediaRejected, processUpload, type MediaKind } from '@/lib/site-media';
import { cutoutProvider } from '@/lib/cutout';
import { countStorageBytes, refusalResponse, withinLimit } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/** Uploads a site may hold for additions at once (ADD-7). */
const MAX_HELD_UPLOADS = 60;

/** GET: the website's images, newest first (PW-114). */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  const assets = await prisma.siteAsset.findMany({
    where: { websiteId: access.website!.id },
    orderBy: { createdAt: 'desc' },
    select: ASSET_SELECT,
    take: 200,
  });
  // PW-242: whether a photo can be cut out here (the editor offers it only then).
  return NextResponse.json({ assets, cutout: cutoutProvider() !== null }, { headers: { 'cache-control': 'no-store' } });
}

/**
 * POST multipart: file, kind, alt, attestNotAi ("true"). The image is sniffed,
 * sanitized and normalized before it is stored; see lib/site-media.ts.
 */
export async function POST(req: NextRequest, { params }: Params) {
  let access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  // ADD-7: someone who may ask for site additions may upload the photos for one. The upload
  // is held: public site hosts do not show it until a release they serve uses it.
  let held = false;
  if (!access.ok && access.response.status === 403) {
    const asker = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'request_addition' } });
    if (asker.ok) {
      access = asker;
      held = true;
    }
  }
  if (!access.ok) return access.response;
  if (held && (await prisma.siteAsset.count({ where: { websiteId: access.website!.id, held: true } })) >= MAX_HELD_UPLOADS) {
    return NextResponse.json({ error: `This site has ${MAX_HELD_UPLOADS} photos waiting for site additions. Remove some you no longer need first.` }, { status: 409 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Send the image as multipart form data' }, { status: 400 });
  }
  const file = form.get('file');
  const kind = String(form.get('kind') ?? '');
  const alt = String(form.get('alt') ?? '').trim();
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose an image to upload' }, { status: 400 });
  if (!(MEDIA_KINDS as readonly string[]).includes(kind)) return NextResponse.json({ error: 'Pick what kind of image this is' }, { status: 400 });
  if (alt.length > 200) return NextResponse.json({ error: 'Keep the description under 200 characters' }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: 'Images can be up to 4 MB.' }, { status: 413 });

  try {
    const processed = await processUpload(Buffer.from(await file.arrayBuffer()), {
      kind: kind as MediaKind,
      attestedNotAi: form.get('attestNotAi') === 'true',
    });
    // BILL-7: the plan's media storage, counted under the org's limits lock with the insert.
    const stored = await withinLimit(
      params.orgId,
      { limit: 'storageBytes', used: countStorageBytes(params.orgId), adding: processed.sizeBytes },
      (tx) =>
        tx.siteAsset.create({
          data: {
            websiteId: access.website!.id,
            organizationId: params.orgId,
            kind,
            alt,
            mimeType: processed.mimeType,
            width: processed.width,
            height: processed.height,
            hasAlpha: processed.hasAlpha,
            sizeBytes: processed.sizeBytes,
            sha256: processed.sha256,
            data: processed.data,
            createdById: access.userId,
            held,
          },
          select: ASSET_SELECT,
        }),
    );
    if (!stored.ok) return refusalResponse(stored);
    const asset = stored.value;
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.media.upload', extra: { websiteId: access.website!.id, assetId: asset.id, ...(held && { via: 'request_addition', held: true }) } });
    // The org's storage use. The media library itself has no live topic.
    publishSoon(topics.org(params.orgId).usage);
    return NextResponse.json({ asset, src: `asset:${asset.id}` }, { status: 201 });
  } catch (e) {
    if (e instanceof MediaRejected) return NextResponse.json({ error: e.message }, { status: 422 });
    return NextResponse.json({ error: 'The upload failed. Try again.' }, { status: 500 });
  }
}
