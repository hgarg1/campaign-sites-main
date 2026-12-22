import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { requireAdmin } from '@/lib/require-admin';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { issuePreviewToken, previewUrl } from '@/lib/preview-token';

export const dynamic = 'force-dynamic';

/** A short-lived link to the request's preview, for staff reviewing or signing it off. */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  // live: exempt — mints a short-lived preview link; nothing stored changes
  const auth = await requireAdmin(ADDITION_CLAIMS.read);
  if (!auth.ok) return auth.error;
  const r = await prisma.additionRequest.findUnique({ where: { id: params.id }, select: { previewReleaseId: true, websiteId: true, status: true } });
  if (!r?.previewReleaseId || r.status === 'DRAFT') return NextResponse.json({ error: 'It has no preview' }, { status: 404 });
  const release = await prisma.siteRelease.findFirst({ where: { id: r.previewReleaseId, websiteId: r.websiteId }, select: { id: true } });
  if (!release) return NextResponse.json({ error: 'It has no preview' }, { status: 404 });
  try {
    const { token, expiresAt } = issuePreviewToken(release.id);
    return NextResponse.json({ url: previewUrl(release.id, token), expiresAt }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Previews are not available right now' }, { status: 503 });
  }
}
