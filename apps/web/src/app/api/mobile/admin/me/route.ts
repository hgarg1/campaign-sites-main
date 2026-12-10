/**
 * GET /api/mobile/admin/me (MOB-27): whether this app session may open the
 * platform-admin workspace, and what it may do there.
 *
 *   { access: 'none', can: [] }              not an admin with mobile access
 *   { access: 'passkey_required', can: [] }  may, after signing in with a passkey
 *   { access: 'granted', can: [...] }        each capability from its web claim
 *
 * It answers about the caller only, so it isn't behind requireMobileAdmin: the
 * app asks it to decide whether to offer the workspace at all.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { MobileAdminMe } from '@campaignsites/api-types';
import { capabilitiesOf, readMobileAdminAccess } from '@/lib/mobile-admin';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const read = await readMobileAdminAccess(request);
  if (read.kind === 'no_session') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (read.kind === 'not_app') {
    return NextResponse.json({ error: 'Only the mobile app uses these routes.', code: 'app_only' }, { status: 403 });
  }
  const body: MobileAdminMe = {
    access: read.access,
    can: read.access === 'granted' ? capabilitiesOf(read.permissions) : [],
  };
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
