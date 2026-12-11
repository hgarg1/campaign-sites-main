/**
 * GET /api/mobile/admin/organizations/[id] (MOB-32): one organization, with
 * what suspending or reactivating it would reach below it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { organizationDetail } from '@/lib/mobile-admin-organizations';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.organizations);
  if (!auth.ok) return auth.error;
  try {
    const org = await organizationDetail(params.id);
    if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    return NextResponse.json(org, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin organization detail failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load this organization. Try again.' }, { status: 500 });
  }
}
