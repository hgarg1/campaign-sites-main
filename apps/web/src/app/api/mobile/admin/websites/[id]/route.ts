/** GET /api/mobile/admin/websites/[id] (MOB-33): one website, with the web's websites:read claim. */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { websiteDetail } from '@/lib/mobile-admin-websites';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.websites);
  if (!auth.ok) return auth.error;
  try {
    const site = await websiteDetail(params.id);
    if (!site) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
    return NextResponse.json(site, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin website detail failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load this website. Try again.' }, { status: 500 });
  }
}
