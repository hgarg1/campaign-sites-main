/**
 * GET /api/mobile/admin/users?q=&page= (MOB-31): the users list, searched by
 * name or email, newest first; the web's list (lib/admin-users) and its claim.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { searchUsers } from '@/lib/mobile-admin-users';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.users);
  if (!auth.ok) return auth.error;
  const q = request.nextUrl.searchParams;
  const page = Math.min(Math.max(Number.parseInt(q.get('page') ?? '1', 10) || 1, 1), 10_000);
  try {
    return NextResponse.json(await searchUsers(q.get('q') ?? '', page), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin user search failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t search users. Try again.' }, { status: 500 });
  }
}
