/**
 * GET /api/auth/devices: the phones you are signed in on in the mobile app.
 * Open to the app too, so a phone can show (and sign out) the others.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getRequestSession } from '@/lib/request-session';
import { listSignedInDevices } from '@/lib/mobile-devices';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const devices = await listSignedInDevices(session.userId);
    return NextResponse.json({ devices, currentDeviceId: session.deviceId });
  } catch (error) {
    logger.error('Failed to list devices', 'mobile-devices', error);
    return NextResponse.json({ error: 'Your devices could not be loaded. Try again.' }, { status: 500 });
  }
}
