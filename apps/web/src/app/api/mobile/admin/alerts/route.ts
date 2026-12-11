/**
 * GET /api/mobile/admin/alerts (MOB-30): the admin workspace's Alerts. The
 * services' health and the open alerts need the claim the web's Monitoring
 * checks; failed builds are included when the admin also holds the web's
 * jobs claim. Read-only, so not audited on success, as on the web.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { mobileAdminAlerts } from '@/lib/mobile-admin-alerts';
import { checkResolved } from '@/lib/rbac';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.alerts);
  if (!auth.ok) return auth.error;
  try {
    const body = await mobileAdminAlerts({ builds: checkResolved(auth.permissions, CAPABILITY_CLAIMS.builds) });
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile admin alerts failed', 'admin', error);
    return NextResponse.json({ error: 'Couldn’t load alerts. Try again.' }, { status: 500 });
  }
}
