import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { getRequestSession } from '@/lib/request-session';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * ADD-20: the tenant bell's "For you" leaves these out (`exclude=governance`):
 * its Governance tab lists the same events from their own table.
 */
const GOVERNANCE_TYPES = [
  'GOVERNANCE_VOTE_REQUESTED',
  'GOVERNANCE_VOTE_CAST',
  'GOVERNANCE_PROPOSAL_APPROVED',
  'GOVERNANCE_PROPOSAL_REJECTED',
  'GOVERNANCE_PROPOSAL_EXPIRED',
] as const;

/** One organization's notices, without governance's when asked: only ever narrows this person's own. */
function narrowing(orgId: unknown, exclude: unknown): { ok: true; where: object } | { ok: false } {
  if (orgId !== undefined && orgId !== null && (typeof orgId !== 'string' || !ORG_ID.test(orgId))) return { ok: false };
  return {
    ok: true,
    where: {
      ...(orgId ? { orgId } : {}),
      ...(exclude === 'governance' ? { type: { notIn: [...GOVERNANCE_TYPES] } } : {}),
    },
  };
}

export async function GET(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const unreadOnly = searchParams.get('unread') === 'true';
  const limit = Math.min(parseInt(searchParams.get('limit') ?? '20'), 50);
  const page = Math.max(parseInt(searchParams.get('page') ?? '1'), 1);
  const skip = (page - 1) * limit;
  // ADD-20: one organization's notices (the tenant bell).
  const narrow = narrowing(searchParams.get('orgId'), searchParams.get('exclude'));
  if (!narrow.ok) return NextResponse.json({ error: 'Invalid orgId' }, { status: 400 });
  const scope = narrow.where;

  try {
    const where = {
      recipientId: session.userId,
      ...scope,
      ...(unreadOnly ? { readAt: null } : {}),
    };

    const [data, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip,
        select: { id: true, type: true, title: true, body: true, data: true, orgId: true, readAt: true, createdAt: true },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { recipientId: session.userId, ...scope, readAt: null } }),
    ]);

    return NextResponse.json({ data, total, unreadCount, page, limit });
  } catch {
    return NextResponse.json({ data: [], total: 0, unreadCount: 0, page, limit });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getRequestSession(request, { allowMobile: true });
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => ({})) as { ids?: string[]; all?: boolean; orgId?: unknown; exclude?: unknown };
  // ADD-20: "mark all read" in one organization's bell marks only what that list shows. A bad
  // organization is refused, never dropped: dropping it would mark every organization's read.
  const narrow = narrowing(body.orgId, body.exclude);
  if (!narrow.ok) return NextResponse.json({ error: 'Invalid orgId' }, { status: 400 });
  const orgScope = narrow.where;
  if (body.ids !== undefined && (!Array.isArray(body.ids) || body.ids.length > 100 || body.ids.some((id) => typeof id !== 'string'))) {
    return NextResponse.json({ error: 'Invalid ids' }, { status: 400 });
  }
  const now = new Date();

  try {
    let updated = 0;
    if (body.all) {
      const result = await prisma.notification.updateMany({
        where: { recipientId: session.userId, ...orgScope, readAt: null },
        data: { readAt: now },
      });
      updated = result.count;
    } else if (body.ids?.length) {
      const result = await prisma.notification.updateMany({
        where: { id: { in: body.ids }, recipientId: session.userId, readAt: null },
        data: { readAt: now },
      });
      updated = result.count;
    }
    // The bells and notification pages, on every screen this person has open.
    if (updated > 0) publishSoon(topics.user(session.userId).notifications);
    return NextResponse.json({ updated });
  } catch {
    return NextResponse.json({ updated: 0 });
  }
}
