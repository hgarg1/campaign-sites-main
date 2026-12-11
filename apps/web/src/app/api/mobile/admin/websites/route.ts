/**
 * GET /api/mobile/admin/websites?q=&page= (MOB-33): every website, searched
 * by name, slug or domain, newest first, 25 a page, with the web's
 * websites:read claim.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { searchWebsites } from '@/lib/mobile-admin-websites';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.websites);
  if (!auth.ok) return auth.error;
  const q = request.nextUrl.searchParams;
  const page = Math.min(Math.max(Number.parseInt(q.get('page') ?? '1', 10) || 1, 1), 10_000);
  try {
    return NextResponse.json(await searchWebsites(q.get('q') ?? '', page), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin website search failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t search websites. Try again.' }, { status: 500 });
  }
}
