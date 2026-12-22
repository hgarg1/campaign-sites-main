/**
 * DELETE /api/auth/devices/[deviceId]: sign one of your own phones out of the
 * mobile app. Its session stops working on its next request. Only your own
 * devices: another person's id is "not found". Logged, with where from.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getRequestSession } from '@/lib/request-session';
import { revokeMobileDevice } from '@/lib/mobile-devices';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function DELETE(request: NextRequest, { params }: { params: { deviceId: string } }) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const done = await revokeMobileDevice({ deviceId: params.deviceId, userId: session.userId, revokedByUserId: session.userId });
    if (!done) return NextResponse.json({ error: 'That device is not signed in.' }, { status: 404 });
    // Recorded like other self-service account changes, with where it was done
    // from: a phone signing out its owner's other phones is worth seeing later.
    logger.info('Phone signed out by its owner', 'auth', {
      userId: session.userId,
      deviceId: params.deviceId,
      from: session.channel === 'mobile' ? `app on device ${session.deviceId}` : 'web',
    });
    // Its devices lists, and the admin's page for this person (its phones card). The phone's live sockets close (PUSH-8) in revokeMobileDevice.
    publishSoon(topics.user(session.userId).devices, topics.admin.user(session.userId));
    return NextResponse.json({ success: true, signedOutThisDevice: params.deviceId === session.deviceId });
  } catch (error) {
    logger.error('Failed to sign out a device', 'mobile-devices', error);
    return NextResponse.json({ error: 'The device could not be signed out. Try again.' }, { status: 500 });
  }
}
