import { NextRequest, NextResponse } from 'next/server';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { getEmailDeliveryStatus } from '@/lib/email-service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/settings/email - How email is delivered.
 *
 * Read-only: delivery is Resend, configured by the RESEND_API_KEY and
 * EMAIL_FROM environment variables, not from the portal. The key itself is
 * never returned, only whether it is set.
 */
export async function GET(request: NextRequest) {
  const sessionToken = request.cookies.get('campaignsites_session')?.value;
  const userId = sessionToken ? (await parseAndVerifySessionToken(sessionToken))?.userId : undefined;
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await hasSystemAdminPermission(userId, 'system_admin_portal:settings:read'))) {
    return NextResponse.json({ error: 'Forbidden: insufficient permissions' }, { status: 403 });
  }

  return NextResponse.json(getEmailDeliveryStatus());
}
