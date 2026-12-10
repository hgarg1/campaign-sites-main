import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { additionDetail } from '@/lib/addition-queue';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/** ADD-11: one request, in full, with what this admin may do to it. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin(ADDITION_CLAIMS.read);
  if (!auth.ok) return auth.error;
  try {
    const detail = await additionDetail(params.id, auth.userId);
    if (!detail) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(detail, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    logger.error('Addition detail failed', 'admin', error, { id: params.id });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
