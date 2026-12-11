/**
 * GET /api/mobile/admin/releases?kind=builds|submissions&platform=&profile=
 * (MOB-34): the mobile app's latest builds or store submissions, with the
 * web's mobile:read claim.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { releaseList } from '@/lib/mobile-admin-releases';
import { readHistoryQuery } from '@/lib/mobile-history';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.releases);
  if (!auth.ok) return auth.error;
  // The phone shows the newest page only: a cursor isn't read.
  const asked = new URLSearchParams(request.nextUrl.searchParams);
  asked.delete('after');
  const q = readHistoryQuery(asked);
  if ('error' in q) return NextResponse.json({ error: q.error }, { status: 400 });
  try {
    return NextResponse.json(await releaseList(q), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin release history failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load the app’s releases. Try again.' }, { status: 500 });
  }
}
