/**
 * GET /api/mobile/admin/builds?show=all|failed|running (MOB-36): websites'
 * latest build runs and the queue, with the web's jobs:read claim (the Build
 * Jobs page's); the platform's model spend only with its analytics claim, as
 * the web's /api/admin/llm/costs.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { MobileAdminBuildShow } from '@campaignsites/api-types';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { buildRunList, SHOWS, SPEND_CLAIM } from '@/lib/mobile-admin-builds';
import { checkResolved } from '@/lib/rbac';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.builds);
  if (!auth.ok) return auth.error;
  const show = request.nextUrl.searchParams.get('show') ?? 'all';
  if (!SHOWS.includes(show as MobileAdminBuildShow)) return NextResponse.json({ error: 'show must be all, failed or running' }, { status: 400 });
  try {
    return NextResponse.json(await buildRunList(show as MobileAdminBuildShow, { spend: checkResolved(auth.permissions, SPEND_CLAIM) }), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin builds failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load the builds. Try again.' }, { status: 500 });
  }
}
