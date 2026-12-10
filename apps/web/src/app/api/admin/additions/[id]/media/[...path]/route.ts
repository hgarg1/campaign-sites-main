import { NextRequest, NextResponse } from 'next/server';
import { parseMediaPath } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { requireAdmin } from '@/lib/require-admin';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { derivativeResponse } from '@/lib/site-media';

export const dynamic = 'force-dynamic';

/** The request's own photos, for staff. Only the uploads the request names, of its own website. */
export async function GET(_req: NextRequest, { params }: { params: { id: string; path: string[] } }) {
  const auth = await requireAdmin(ADDITION_CLAIMS.read);
  if (!auth.ok) return auth.error;
  const r = await prisma.additionRequest.findUnique({ where: { id: params.id }, select: { websiteId: true, assetIds: true, status: true } });
  const wanted = parseMediaPath(params.path);
  // A draft is the tenant's own (lib/addition-queue.ts).
  if (!r || r.status === 'DRAFT' || !wanted || !r.assetIds.includes(wanted.id)) return new NextResponse('Not found', { status: 404 });
  try {
    return await derivativeResponse(params.path, r.websiteId, 'private', async (assetId) => r.assetIds.includes(assetId));
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
