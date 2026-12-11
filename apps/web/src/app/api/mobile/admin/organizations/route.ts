/**
 * GET /api/mobile/admin/organizations?q=&page= (MOB-32): organizations,
 * searched by name or slug, newest first, with the web's claim.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { searchOrganizations } from '@/lib/mobile-admin-organizations';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.organizations);
  if (!auth.ok) return auth.error;
  const q = request.nextUrl.searchParams;
  const page = Math.min(Math.max(Number.parseInt(q.get('page') ?? '1', 10) || 1, 1), 10_000);
  try {
    return NextResponse.json(await searchOrganizations(q.get('q') ?? '', page), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin organization search failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t search organizations. Try again.' }, { status: 500 });
  }
}
