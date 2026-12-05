import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { CUTOUT_ENABLED } from '@/lib/site-media';

export const dynamic = 'force-dynamic';

/**
 * Background removal for the split-portrait hero, behind MEDIA_CUTOUT_ENABLED.
 * No vendor is wired yet (PW-114 allows this to ship in M2), so the route
 * reports that it is unavailable either way.
 */
export async function POST(_req: NextRequest, { params }: { params: { orgId: string; websiteId: string; assetId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;
  return NextResponse.json(
    { error: CUTOUT_ENABLED ? 'Background removal has no provider configured yet' : 'Background removal is not enabled' },
    { status: 501 },
  );
}
