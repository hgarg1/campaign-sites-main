import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { requireAdmin } from '@/lib/require-admin';

export const dynamic = 'force-dynamic';

const PAGE = 25;
const PLATFORMS = new Set(['ios', 'android']);
const PROFILE = /^[A-Za-z0-9_.-]{1,64}$/;
const ID = /^[0-9a-f-]{36}$/;

/**
 * GET /api/admin/mobile/history (MOB-8): the mobile app's builds or store
 * submissions, newest first, as Expo's webhooks reported them.
 *   kind=builds|submissions (default builds), platform=ios|android,
 *   profile=<eas.json profile> (builds only), after=<id of the last row shown>.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:mobile:read');
  if (!auth.ok) return auth.error;

  const q = req.nextUrl.searchParams;
  const kind = q.get('kind') ?? 'builds';
  if (kind !== 'builds' && kind !== 'submissions') return NextResponse.json({ error: 'kind must be builds or submissions' }, { status: 400 });
  const platform = q.get('platform');
  if (platform && !PLATFORMS.has(platform)) return NextResponse.json({ error: 'platform must be ios or android' }, { status: 400 });
  const profile = q.get('profile');
  if (profile && (kind !== 'builds' || !PROFILE.test(profile))) return NextResponse.json({ error: 'Invalid profile' }, { status: 400 });
  const after = q.get('after');
  if (after && !ID.test(after)) return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 });

  const page = {
    orderBy: [{ expoCreatedAt: 'desc' as const }, { id: 'desc' as const }],
    take: PAGE + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
  };

  try {
    const rows =
      kind === 'builds'
        ? await prisma.mobileBuild.findMany({ where: { ...(platform ? { platform } : {}), ...(profile ? { profile } : {}) }, ...page })
        : await prisma.mobileSubmission.findMany({ where: platform ? { platform } : {}, ...page });
    const items = rows.slice(0, PAGE);
    return NextResponse.json({ kind, items, next: rows.length > PAGE ? items[items.length - 1].id : null });
  } catch {
    return NextResponse.json({ error: 'Could not load the history' }, { status: 500 });
  }
}
