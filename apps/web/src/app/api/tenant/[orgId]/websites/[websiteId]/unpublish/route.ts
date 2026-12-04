import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';

export const dynamic = 'force-dynamic';

/** Unpublishing is gated by the same `websites:publish` permission as publishing. */
export async function POST(
  _req: NextRequest,
  { params }: { params: { orgId: string; websiteId: string } }
) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'publish' },
  });
  if (!access.ok) return access.response;

  try {
    // access.website is already scoped to params.orgId.
    const updated = await prisma.website.update({
      where: { id: access.website!.id },
      data: { status: 'DRAFT', publishedAt: null },
    });

    return NextResponse.json({ message: 'Unpublished', websiteId: updated.id, status: updated.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
