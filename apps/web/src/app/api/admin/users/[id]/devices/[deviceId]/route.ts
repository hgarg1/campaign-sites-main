/**
 * DELETE /api/admin/users/[id]/devices/[deviceId]: sign one of a user's phones
 * out of the mobile app (a lost or stolen phone). Needs security:manage_sessions
 * and a justification in the JSON body; audited (lib/mobile-devices).
 */

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { readJustification } from '@/lib/admin-passkeys';
import { signOutDeviceAsAdmin } from '@/lib/mobile-devices';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, { params }: { params: { id: string; deviceId: string } }) {
  const auth = await requireAdmin('system_admin_portal:security:manage_sessions');
  if (!auth.ok) return auth.error;
  const justification = readJustification(await request.json().catch(() => null));
  if (!justification || justification.length < 10) {
    return NextResponse.json({ error: 'A justification of at least 10 characters is required' }, { status: 400 });
  }
  try {
    const result = await signOutDeviceAsAdmin({
      actorId: auth.userId,
      userId: params.id,
      deviceId: params.deviceId,
      justification,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // Its live sockets close (PUSH-8) in revokeMobileDevice.
    publishSoon(topics.admin.user(params.id), topics.user(params.id).devices);
    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('Failed to sign out a user’s device', 'mobile-devices', error, { userId: params.id });
    return NextResponse.json({ error: 'The device could not be signed out. Try again.' }, { status: 500 });
  }
}
