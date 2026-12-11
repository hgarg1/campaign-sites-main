/**
 * GET /api/mobile/admin/users/[id] (MOB-31): one user as the web's user page
 * shows them (lib/admin-user-detail), with the phones they're signed in on.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { userDetail } from '@/lib/mobile-admin-users';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.users);
  if (!auth.ok) return auth.error;
  try {
    const user = await userDetail(params.id);
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    return NextResponse.json(user, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin user detail failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load this user. Try again.' }, { status: 500 });
  }
}
