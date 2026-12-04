import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';

export const dynamic = 'force-dynamic';

/**
 * Still a status flip: there is no renderer or release yet. Milestone 1 of the
 * provisioning worker replaces this with a release-pointer move.
 */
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
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });

    return NextResponse.json({ message: 'Published', websiteId: updated.id, status: updated.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
