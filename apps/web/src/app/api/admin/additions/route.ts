import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { additionQueue, parseQueueQuery, staffAbilities } from '@/lib/addition-queue';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/** ADD-11: the site additions queue. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(ADDITION_CLAIMS.read);
  if (!auth.ok) return auth.error;
  try {
    const [queue, abilities] = await Promise.all([additionQueue(parseQueueQuery(req.nextUrl.searchParams)), staffAbilities(auth.userId)]);
    return NextResponse.json({ ...queue, abilities }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    logger.error('Additions queue failed', 'admin', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
