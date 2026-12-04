import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';

export const dynamic = 'force-dynamic';

/**
 * Still a status flip: nothing consumes it until the provisioning worker lands
 * (milestone 2). Errors are reported rather than answered with a fake success.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: { orgId: string; websiteId: string } }
) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'update' },
  });
  if (!access.ok) return access.response;

  try {
    // access.website is already scoped to params.orgId.
    const updated = await prisma.website.update({
      where: { id: access.website!.id },
      data: { status: 'BUILDING' },
    });

    return NextResponse.json({ message: 'Rebuild triggered', websiteId: updated.id, status: updated.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
