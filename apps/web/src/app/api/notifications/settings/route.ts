/**
 * The signed-in user's notification preferences (web or app):
 *   inApp          off: notifications arrive already read (lib/notifications)
 *   push           off: nothing is pushed to their phones (MOB-6)
 *   disabledTypes  types neither recorded nor pushed
 */

import { NextRequest, NextResponse } from 'next/server';
import { NotificationEventType } from '@prisma/client';
import { prisma } from '@/lib/database';
import { getRequestSession } from '@/lib/request-session';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const DEFAULTS = { inApp: true, push: true, disabledTypes: [] as NotificationEventType[] };
const TYPES = new Set<string>(Object.values(NotificationEventType));

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const settings = await prisma.userNotificationSettings.upsert({
      where: { userId: session.userId },
      create: { userId: session.userId, ...DEFAULTS },
      update: {},
    });
    return NextResponse.json(settings);
  } catch {
    return NextResponse.json({ error: 'Notification settings could not be loaded.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const change: { inApp?: boolean; push?: boolean; disabledTypes?: NotificationEventType[] } = {};
  for (const key of ['inApp', 'push'] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return NextResponse.json({ error: `${key} must be true or false.` }, { status: 400 });
    change[key] = body[key] as boolean;
  }
  if (body.disabledTypes !== undefined) {
    const types = body.disabledTypes;
    if (!Array.isArray(types) || types.some((t) => typeof t !== 'string' || !TYPES.has(t))) {
      return NextResponse.json({ error: 'disabledTypes must list notification types.' }, { status: 400 });
    }
    change.disabledTypes = Array.from(new Set(types)) as NotificationEventType[];
  }

  try {
    const settings = await prisma.userNotificationSettings.upsert({
      where: { userId: session.userId },
      create: { userId: session.userId, ...DEFAULTS, ...change },
      update: change,
    });
    // The settings, on this person's other screens.
    publishSoon(topics.user(session.userId).notifications);
    return NextResponse.json(settings);
  } catch {
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }
}
