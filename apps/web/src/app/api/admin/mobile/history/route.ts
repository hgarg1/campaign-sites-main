import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { mobileHistory, readHistoryQuery } from '@/lib/mobile-history';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/mobile/history (MOB-8): the mobile app's builds or store
 * submissions, newest first, as Expo's webhooks reported them (lib/mobile-
 * history, shared with the app's admin workspace, MOB-34).
 *   kind=builds|submissions (default builds), platform=ios|android,
 *   profile=<eas.json profile> (builds only), after=<id of the last row shown>.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:mobile:read');
  if (!auth.ok) return auth.error;

  const q = readHistoryQuery(req.nextUrl.searchParams);
  if ('error' in q) return NextResponse.json({ error: q.error }, { status: 400 });
  try {
    return NextResponse.json(await mobileHistory(q));
  } catch {
    return NextResponse.json({ error: 'Could not load the history' }, { status: 500 });
  }
}
