/** GET /api/mobile/admin/builds/[id] (MOB-36): one build run and its stages, with the web's jobs:read claim. */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { buildRunDetail, RUN_ID } from '@/lib/mobile-admin-builds';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.builds);
  if (!auth.ok) return auth.error;
  if (!RUN_ID.test(params.id)) return NextResponse.json({ error: 'Build not found' }, { status: 404 });
  try {
    const run = await buildRunDetail(params.id);
    if (!run) return NextResponse.json({ error: 'Build not found' }, { status: 404 });
    return NextResponse.json(run, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin build failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load this build. Try again.' }, { status: 500 });
  }
}
