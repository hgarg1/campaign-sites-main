/** GET /api/mobile/admin/releases/[id]?kind=builds|submissions (MOB-34): one build or submission, with the web's mobile:read claim. */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { releaseDetail } from '@/lib/mobile-admin-releases';
import { EXPO_ID } from '@/lib/mobile-history';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.releases);
  if (!auth.ok) return auth.error;
  const kind = request.nextUrl.searchParams.get('kind') ?? 'builds';
  if (kind !== 'builds' && kind !== 'submissions') return NextResponse.json({ error: 'kind must be builds or submissions' }, { status: 400 });
  if (!EXPO_ID.test(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const found = await releaseDetail(kind, params.id);
    if (!found) return NextResponse.json({ error: kind === 'builds' ? 'Build not found' : 'Submission not found' }, { status: 404 });
    return NextResponse.json(found, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin release failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load this. Try again.' }, { status: 500 });
  }
}
