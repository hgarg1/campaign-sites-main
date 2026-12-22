/**
 * PUT /api/mobile/push-token — { token: "ExponentPushToken[…]" | null }: the app
 * registers (or, with null, withdraws) this phone's Expo push token, on the
 * device its session belongs to. Only an app session can: a web session has no
 * device.
 *
 * A token belongs to one install of the app, so if another device row still
 * holds it, it moves here when that row is the same person's or its session is
 * over (expired, or ended by a password change, a suspension...): a phone gets
 * the pushes of the person signed in on it now, never of the last one. Another
 * person's live session keeps its token (409), so knowing someone's token is
 * not enough to stop their pushes.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { getRequestSession } from '@/lib/request-session';
import { isPushToken, LIVE_DEVICE_SELECT, liveDevice } from '@/lib/push';
import { sessionMaxAgeSeconds } from '@/lib/security-config';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function PUT(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.channel !== 'mobile' || !session.deviceId) {
    return NextResponse.json({ error: 'Only the mobile app registers for push.', code: 'app_only' }, { status: 400 });
  }
  const body = ((await request.json().catch(() => null)) ?? {}) as { token?: unknown };
  const token = body.token ?? null;
  if (token !== null && !isPushToken(token)) {
    return NextResponse.json({ error: 'That is not an Expo push token.', code: 'invalid_token' }, { status: 400 });
  }

  // live: exempt — no screen shows a phone's push token (the devices lists show its name, platform and last use)
  try {
    const deviceId = session.deviceId;
    if (token !== null) {
      const holder = await prisma.mobileDevice.findUnique({ where: { pushToken: token }, select: LIVE_DEVICE_SELECT });
      if (holder && holder.id !== deviceId && holder.userId !== session.userId && liveDevice(holder, await sessionMaxAgeSeconds())) {
        return NextResponse.json({ error: 'That push token is in use by another signed-in account.', code: 'token_in_use' }, { status: 409 });
      }
    }
    const register = () =>
      prisma.mobileDevice.updateMany({
        where: { id: deviceId, userId: session.userId, revokedAt: null },
        data: { pushToken: token },
      });
    const updated =
      token === null
        ? await register()
        : (
            await prisma.$transaction([
              prisma.mobileDevice.updateMany({ where: { pushToken: token, NOT: { id: deviceId } }, data: { pushToken: null } }),
              register(),
            ])
          )[1];
    if (updated.count === 0) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({ success: true, push: token !== null });
  } catch (error) {
    logger.error('Failed to register a push token', 'push', error);
    return NextResponse.json({ error: 'Push could not be set up. Try again.' }, { status: 500 });
  }
}
