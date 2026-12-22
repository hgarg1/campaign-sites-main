import { NextRequest, NextResponse } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { readJustification, setRequirePasskey } from '@/lib/admin-passkeys';
import { logger } from '@/lib/logger';
import { GET as listPasskeys } from '../route';
import { getRequestSession } from '@/lib/request-session';
import { accessChangedSoon, publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

/**
 * One admin's passkeys, for the security page. Had no GET, so it answered 405
 * and the list never loaded. The list handler checks the same claim; it is
 * checked here too, so the guard is visible.
 */
export async function GET(request: NextRequest, { params }: { params: { userId: string } }) {
  const session = await getRequestSession(request);
  if (!session?.userId || !(await hasSystemAdminPermission(session.userId, 'system_admin_portal:security:read'))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  return listPasskeys(request, { params: { slug: [params.userId] } });
}

/**
 * Set or clear User.requirePasskey. Needs security:write and a justification;
 * the guard and the audit row are in lib/admin-passkeys.
 */
export async function PATCH(request: NextRequest, { params }: { params: { userId: string } }) {
  try {
    const session = await getRequestSession(request);
    if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!(await hasSystemAdminPermission(session.userId, 'system_admin_portal:security:write'))) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (typeof body?.requirePasskey !== 'boolean') {
      return NextResponse.json({ error: 'requirePasskey must be true or false' }, { status: 400 });
    }
    const justification = readJustification(body);
    if (!justification) return NextResponse.json({ error: 'A justification is required' }, { status: 400 });

    const result = await setRequirePasskey({
      actorId: session.userId,
      userId: params.userId,
      requirePasskey: body.requirePasskey,
      justification,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    publishSoon(topics.admin.security, topics.admin.user(params.userId), topics.user(params.userId).profile);
    // PUSH-8: requiring a passkey refuses their password sessions (once they hold one); their sockets ask again.
    if (body.requirePasskey) accessChangedSoon(params.userId);
    return NextResponse.json(result.data);
  } catch (error) {
    logger.error('Failed to update passkey requirement', 'admin-passkeys', error, { userId: params.userId });
    return NextResponse.json({ error: 'Failed to update passkey requirement' }, { status: 500 });
  }
}
