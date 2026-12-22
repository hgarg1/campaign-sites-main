/**
 * POST /api/mobile/auth/logout: the app signs out. Its device is signed out
 * (lib/mobile-devices), so the token it held stops working at once, even if a
 * copy of it survives somewhere. Signing out twice is not an error.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getRequestSession } from '@/lib/request-session';
import { revokeMobileDevice } from '@/lib/mobile-devices';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ success: true });
  if (session.channel !== 'mobile' || !session.deviceId) {
    return NextResponse.json({ error: 'This signs out the mobile app. On the web, use /api/auth/logout.' }, { status: 400 });
  }
  // Its devices lists. Its live sockets close (PUSH-8) in revokeMobileDevice.
  if (await revokeMobileDevice({ deviceId: session.deviceId, userId: session.userId, revokedByUserId: session.userId })) {
    // And the admin's page for this person (its phones card).
    publishSoon(topics.user(session.userId).devices, topics.admin.user(session.userId));
  }
  return NextResponse.json({ success: true });
}
