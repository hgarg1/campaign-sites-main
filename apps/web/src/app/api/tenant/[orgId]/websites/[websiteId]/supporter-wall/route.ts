import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
type Status = (typeof STATUSES)[number];
const PAGE_SIZE = 50;

/**
 * PW-219: the supporter-wall moderation queue for one website. Pending
 * messages oldest first (the order they should be read in); approved and
 * hidden ones newest decision first. Visitor hashes never leave the server.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'moderate' } });
  if (!access.ok) return access.response;

  const sp = req.nextUrl.searchParams;
  const asked = sp.get('status') ?? 'PENDING';
  if (!(STATUSES as readonly string[]).includes(asked)) return NextResponse.json({ error: `status must be one of ${STATUSES.join(', ')}` }, { status: 400 });
  const status = asked as Status;
  const page = Math.max(parseInt(sp.get('page') ?? '1', 10) || 1, 1);
  const websiteId = access.website!.id;

  try {
    const [rows, grouped] = await Promise.all([
      prisma.supporterMessage.findMany({
        where: { websiteId, status },
        orderBy: status === 'PENDING' ? [{ createdAt: 'asc' }] : [{ reviewedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: { id: true, name: true, town: true, message: true, status: true, createdAt: true, reviewedAt: true, reviewedById: true },
      }),
      prisma.supporterMessage.groupBy({ by: ['status'], where: { websiteId }, _count: { _all: true } }),
    ]);
    const reviewerIds = [...new Set(rows.map((r) => r.reviewedById).filter((id): id is string => Boolean(id)))];
    const reviewers = reviewerIds.length
      ? await prisma.user.findMany({ where: { id: { in: reviewerIds } }, select: { id: true, name: true, email: true } })
      : [];
    const reviewerName = new Map(reviewers.map((u) => [u.id, u.name || u.email]));
    const counts = Object.fromEntries(STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?._count._all ?? 0]));
    return NextResponse.json(
      {
        data: rows.map(({ reviewedById, ...r }) => ({ ...r, reviewedBy: reviewedById ? reviewerName.get(reviewedById) ?? null : null })),
        counts,
        pagination: { page, pageSize: PAGE_SIZE, total: counts[status] },
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
