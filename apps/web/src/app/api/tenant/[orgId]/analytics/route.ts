import type { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { getAuthUserId, verifyOrgMember } from '@/app/api/tenant/auth-utils';

export const dynamic = 'force-dynamic';

const FUNDRAISING_WINDOW_DAYS = 30;
const REVERSAL_KINDS = ['refund', 'void', 'chargeback'];

function emptyTotals() {
  return { donations: 0, grossCents: 0, refundedCents: 0, reversals: 0, missingAmounts: 0 };
}

async function getFundraising(organizationId: string, websites: { id: string; name: string }[]) {
  const end = new Date();
  const start = new Date(end.getTime() - FUNDRAISING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const window = { gte: start, lte: end };
  const where = {
    organizationId,
    OR: [{ occurredAt: window }, { occurredAt: null, receivedAt: window }],
  };
  const groupByWebsite = (filter: Prisma.ContributionEventWhereInput) => prisma.contributionEvent.groupBy({
    by: ['websiteId'],
    where: { ...where, ...filter },
    _sum: { amountCents: true },
    _count: { _all: true, amountCents: true },
  });

  const [donations, refunds, negativeRefunds] = await prisma.$transaction([
    groupByWebsite({ kind: 'donation' }),
    groupByWebsite({
      kind: { in: REVERSAL_KINDS },
      AND: [{ OR: [{ amountCents: { gte: 0 } }, { amountCents: null }] }],
    }),
    groupByWebsite({ kind: { in: REVERSAL_KINDS }, amountCents: { lt: 0 } }),
  ], { isolationLevel: 'RepeatableRead' });

  const totals = emptyTotals();
  const unattributed = emptyTotals();
  const websiteRows = websites.map(({ id, name }) => ({ websiteId: id, websiteName: name, ...emptyTotals() }));
  const byWebsite = new Map(websiteRows.map((site) => [site.websiteId, site]));

  for (const row of donations) {
    const site = row.websiteId === null ? undefined : byWebsite.get(row.websiteId);
    for (const bucket of [totals, site ?? unattributed]) {
      bucket.donations += row._count._all;
      bucket.grossCents += row._sum.amountCents ?? 0;
      bucket.missingAmounts += row._count._all - row._count.amountCents;
    }
  }

  // Providers can send reversals with either sign. Aggregate them separately
  // so a positive refund and a negative refund never cancel each other out.
  for (const row of [...refunds, ...negativeRefunds]) {
    const site = row.websiteId === null ? undefined : byWebsite.get(row.websiteId);
    for (const bucket of [totals, site ?? unattributed]) {
      bucket.refundedCents += Math.abs(row._sum.amountCents ?? 0);
      bucket.reversals += row._count._all;
      bucket.missingAmounts += row._count._all - row._count.amountCents;
    }
  }

  return {
    windowDays: FUNDRAISING_WINDOW_DAYS,
    totals,
    byWebsite: websiteRows,
    unattributed,
  };
}

export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { orgId } = params;
  try {
    const member = await verifyOrgMember(userId, orgId);
    if (!member) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const websites = await prisma.website.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const websiteIds = websites.map(({ id }) => id);
    const canViewFundraising = member.role === 'OWNER' || member.role === 'ADMIN';
    const [totalBuilds, completedBuilds, recentBuilds, fundraising] = await Promise.all([
      prisma.buildJob.count({ where: { websiteId: { in: websiteIds } } }),
      prisma.buildJob.count({ where: { websiteId: { in: websiteIds }, status: 'COMPLETED' } }),
      prisma.buildJob.findMany({
        where: { websiteId: { in: websiteIds } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, status: true, websiteId: true, createdAt: true, website: { select: { name: true } } },
      }),
      canViewFundraising ? getFundraising(orgId, websites) : null,
    ]);

    return NextResponse.json({
      totalVisitors: null,
      conversionRate: null,
      fundraising,
      totalBuilds,
      completedBuilds,
      successRate: totalBuilds > 0 ? Math.round((completedBuilds / totalBuilds) * 1000) / 10 : 0,
      recentBuilds: recentBuilds.map((build) => ({
        id: build.id,
        status: build.status,
        websiteId: build.websiteId,
        websiteName: build.website.name,
        createdAt: build.createdAt,
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error('Could not load tenant analytics', 'tenant-analytics', { orgId, error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: 'Could not load analytics. Try again.' }, { status: 500 });
  }
}
