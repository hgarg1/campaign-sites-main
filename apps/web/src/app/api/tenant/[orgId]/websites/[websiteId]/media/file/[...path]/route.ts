import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { derivativeResponse } from '@/lib/site-media';

export const dynamic = 'force-dynamic';

/** The same derivatives for the editor's preview, to org members who can read the site. */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string; websiteId: string; path: string[] } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    // Signed-in members of the site see every upload, held ones included (ADD-7).
    return await derivativeResponse(params.path, access.website!.id, 'private', async () => true);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
