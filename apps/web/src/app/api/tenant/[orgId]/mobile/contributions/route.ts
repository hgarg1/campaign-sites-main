/**
 * GET /api/tenant/{orgId}/mobile/contributions (MOB-17): what came in, for the
 * app. Owners and admins only, as on the web; read-only.
 *
 * Less than the web shows, on purpose (plan §10): a donor is a first name and
 * a last initial; no email, address, refcode, form, provider ids or sync
 * details leave here. The phone needs to know money is arriving and whether
 * anything needs fixing on the web, not who to contact.
 *
 * Totals are rolling (24 hours, 7 and 30 days) so they don't depend on a time
 * zone. An event counts at the time it happened, or was received if the
 * provider didn't say. Refunds, voids and chargebacks are their own total, not
 * subtracted: what the provider reported is what is shown.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { logger } from '@/lib/logger';
import type { MobileContribution, MobileContributions, MobileContributionTotal } from '@campaignsites/api-types';

export const dynamic = 'force-dynamic';

const DAY = 86_400_000;
const WINDOWS = [
  { key: 'day', ms: DAY },
  { key: 'week', ms: 7 * DAY },
  { key: 'month', ms: 30 * DAY },
] as const;
const RECENT = 25;
/** Read a few more than shown, so ones that arrived late still land in order. */
const READ = 60;
const BACK = new Set(['refund', 'void', 'chargeback']);
const PROVIDER: Record<string, string> = { actblue: 'ActBlue', anedot: 'Anedot', winred: 'WinRed' };

/** "Maria G." from what the provider sent; null when it sent no name. */
function donorName(first: string | null, last: string | null): string | null {
  const f = first?.trim().split(/\s+/)[0] ?? '';
  const l = last?.trim().charAt(0).toUpperCase() ?? '';
  if (!f && !l) return null;
  return l ? `${f} ${l}.`.trim() : f;
}

function since(from: Date) {
  return { OR: [{ occurredAt: { gte: from } }, { occurredAt: null, receivedAt: { gte: from } }] };
}

export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;

  try {
    const now = Date.now();
    const org = { organizationId: params.orgId };
    const totals = await Promise.all(
      WINDOWS.map(async ({ key, ms }): Promise<[string, MobileContributionTotal]> => {
        const groups = await prisma.contributionEvent.groupBy({
          by: ['kind'],
          where: { ...org, kind: { in: ['donation', ...BACK] }, ...since(new Date(now - ms)) },
          _sum: { amountCents: true },
          _count: { _all: true },
        });
        const recurring = await prisma.contributionEvent.count({ where: { ...org, kind: 'donation', recurring: true, ...since(new Date(now - ms)) } });
        const donation = groups.find((g) => g.kind === 'donation');
        const back = groups.filter((g) => BACK.has(g.kind));
        return [
          key,
          {
            raisedCents: donation?._sum.amountCents ?? 0,
            count: donation?._count._all ?? 0,
            recurring,
            refundedCents: back.reduce((n, g) => n + Math.abs(g._sum.amountCents ?? 0), 0),
            refunds: back.reduce((n, g) => n + g._count._all, 0),
          },
        ];
      }),
    );

    const [rows, notSynced] = await Promise.all([
      prisma.contributionEvent.findMany({
        where: { ...org, kind: { in: ['donation', ...BACK] } },
        orderBy: { receivedAt: 'desc' },
        take: READ,
        select: {
          id: true, kind: true, amountCents: true, donorFirstName: true, donorLastName: true, recurring: true, occurredAt: true, receivedAt: true, provider: true,
          website: { select: { name: true } },
        },
      }),
      prisma.contributionEvent.count({ where: { ...org, syncStatus: { in: ['failed', 'dead'] } } }),
    ]);

    const recent: MobileContribution[] = rows
      .map((r): MobileContribution => ({
        id: r.id,
        kind: r.kind === 'donation' ? 'donation' : 'refund',
        amountCents: r.amountCents === null ? null : Math.abs(r.amountCents),
        donor: donorName(r.donorFirstName, r.donorLastName),
        recurring: r.recurring,
        at: (r.occurredAt ?? r.receivedAt).toISOString(),
        via: r.website?.name ?? PROVIDER[r.provider] ?? r.provider,
      }))
      // Newest first by when it happened: webhooks retry and backfill out of order.
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, RECENT);

    const body: MobileContributions = {
      totals: Object.fromEntries(totals) as MobileContributions['totals'],
      recent,
      notSynced,
      asOf: new Date(now).toISOString(),
    };
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile contributions failed', 'contributions', { orgId: params.orgId, error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: 'Could not load contributions. Try again.' }, { status: 500 });
  }
}
