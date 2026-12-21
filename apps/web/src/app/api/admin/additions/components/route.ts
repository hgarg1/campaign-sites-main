import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { requireAdmin } from '@/lib/require-admin';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { promoteComponent } from '@/lib/addition-staff-actions';
import { staffAbilities } from '@/lib/addition-queue';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/** ADD-13: the components built for additions, and who may use them. */
export async function GET() {
  const auth = await requireAdmin(ADDITION_CLAIMS.read);
  if (!auth.ok) return auth.error;
  const abilities = await staffAbilities(auth.userId);
  const rows = await prisma.catalogComponent.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: {
      key: true, scope: true, requestId: true, note: true, createdAt: true, promotedAt: true,
      entitlements: { select: { organizationId: true, includeDescendants: true, organization: { select: { name: true } } } },
    },
  });
  return NextResponse.json(
    {
      canCatalog: abilities.catalog,
      items: rows.map((c) => ({
        key: c.key,
        scope: c.scope,
        requestId: c.requestId,
        note: c.note,
        createdAt: c.createdAt.toISOString(),
        promotedAt: c.promotedAt?.toISOString() ?? null,
        organizations: c.entitlements.map((e) => ({ id: e.organizationId, name: e.organization.name, includeDescendants: e.includeDescendants })),
      })),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/** POST { key, reason }: a scoped component joins the catalogue, for everyone. */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(ADDITION_CLAIMS.catalog);
  if (!auth.ok) return auth.error;
  let body: { key?: unknown; reason?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Body must be { key, reason }' }, { status: 400 });
  }
  if (typeof body.key !== 'string' || typeof body.reason !== 'string') return NextResponse.json({ error: 'Body must be { key, reason }' }, { status: 400 });
  try {
    const result = await promoteComponent(body.key, auth.userId, body.reason);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // The Components tab of every admin's additions page.
    publishSoon(topics.admin.additions);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logger.error('Component promotion failed', 'admin', error, { key: body.key });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
