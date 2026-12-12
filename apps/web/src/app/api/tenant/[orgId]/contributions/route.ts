/**
 * PW-405: the org's contributions as received by webhook, with where each
 * stands in the CRM sync. Donor details, so owners and admins only. The raw
 * body is never returned.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';

export const dynamic = 'force-dynamic';

const STATUSES = new Set(['pending', 'synced', 'skipped', 'failed', 'dead', 'paused']);

export async function GET(req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;

  const status = req.nextUrl.searchParams.get('status');
  const where = { organizationId: params.orgId, ...(status && STATUSES.has(status) ? { syncStatus: status } : {}) };
  const [rows, counts] = await Promise.all([
    prisma.contributionEvent.findMany({
      where,
      orderBy: { receivedAt: 'desc' },
      take: 200,
      select: {
        id: true, provider: true, kind: true, amountCents: true, donorFirstName: true, donorLastName: true, donorEmail: true, refcode: true, recurring: true,
        occurredAt: true, receivedAt: true, syncStatus: true, syncAttempts: true, syncError: true, syncedAt: true, nextAttemptAt: true, crmProvider: true,
        website: { select: { id: true, name: true } },
      },
    }),
    prisma.contributionEvent.groupBy({ by: ['syncStatus'], where: { organizationId: params.orgId }, _count: { _all: true } }),
  ]);
  return NextResponse.json(
    { data: rows, counts: Object.fromEntries(counts.map((c) => [c.syncStatus, c._count._all])) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
