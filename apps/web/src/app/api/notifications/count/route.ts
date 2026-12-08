import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { getRequestSession } from '@/lib/request-session';

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const unreadCount = await prisma.notification.count({
      where: { recipientId: session.userId, readAt: null },
    });
    return NextResponse.json({ unreadCount });
  } catch {
    return NextResponse.json({ unreadCount: 0 });
  }
}
