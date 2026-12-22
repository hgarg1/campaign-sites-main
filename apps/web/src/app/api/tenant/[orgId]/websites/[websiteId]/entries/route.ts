import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { ENTRY_FEATURES, isEntryFeature, type EntryFeature } from '@campaignsites/site-spec';
import { revalidateLiveFeed } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { checkStaffEntry, isOffset, isStaffFeature } from '@/lib/entries';
import { logger } from '@/lib/logger';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog, writeViewAudit } from '@/app/api/tenant/auth-utils';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

const STATUSES = ['RECEIVED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
type Status = (typeof STATUSES)[number];
const PAGE_SIZE = 50;
/** Staff entries listed by when they happen rather than when they were posted. */
const SCHEDULED = new Set<EntryFeature>(['volunteerShift', 'candidateStop']);

/** Fields staff see. Visitor hashes, user agents and de-duplication keys never leave the server. */
const STAFF_VIEW = {
  id: true,
  status: true,
  ref: true,
  facet: true,
  quantity: true,
  startsAt: true,
  data: true,
  reply: true,
  createdAt: true,
  reviewedAt: true,
  reviewedById: true,
  authorId: true,
} satisfies Prisma.CapabilityEntrySelect;

/**
 * PW-220: engagement-pack entries for one website.
 *
 *   GET                  counts per feature and status (no personal data; websites:read)
 *   GET ?feature=&status= one feature's entries, with the permission ENTRY_FEATURES names
 *   POST { feature, data, tzOffset }  staff post a shift, stop, update or fact check
 */
export async function GET(req: NextRequest, { params }: Params) {
  const sp = req.nextUrl.searchParams;
  const asked = sp.get('feature');

  if (!asked) {
    const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
    if (!access.ok) return access.response;
    try {
      const grouped = await prisma.capabilityEntry.groupBy({ by: ['feature', 'status'], where: { websiteId: access.website!.id }, _count: { _all: true } });
      const features = (Object.keys(ENTRY_FEATURES) as EntryFeature[]).map((f) => ({
        feature: f,
        label: ENTRY_FEATURES[f].label,
        source: ENTRY_FEATURES[f].source,
        counts: Object.fromEntries(STATUSES.map((s) => [s, grouped.find((g) => g.feature === f && g.status === s)?._count._all ?? 0])),
      }));
      return NextResponse.json({ features }, { headers: { 'cache-control': 'no-store' } });
    } catch {
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }

  if (!isEntryFeature(asked)) return NextResponse.json({ error: 'Unknown feature' }, { status: 404 });
  const feature = asked;
  const def = ENTRY_FEATURES[feature];
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: def.access });
  if (!access.ok) return access.response;

  const status = sp.get('status');
  if (status && !(STATUSES as readonly string[]).includes(status)) return NextResponse.json({ error: `status must be one of ${STATUSES.join(', ')}` }, { status: 400 });
  const page = Math.max(parseInt(sp.get('page') ?? '1', 10) || 1, 1);
  const websiteId = access.website!.id;
  const where: Prisma.CapabilityEntryWhereInput = { websiteId, feature, ...(status ? { status: status as Status } : {}) };

  try {
    const [rows, total, grouped] = await Promise.all([
      prisma.capabilityEntry.findMany({
        where,
        // Waiting entries oldest first (the order to read them in); scheduled ones by date; the rest newest first.
        orderBy: status === 'PENDING' ? [{ createdAt: 'asc' }] : SCHEDULED.has(feature) ? [{ startsAt: 'asc' }] : [{ createdAt: 'desc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: STAFF_VIEW,
      }),
      prisma.capabilityEntry.count({ where }),
      prisma.capabilityEntry.groupBy({ by: ['status'], where: { websiteId, feature }, _count: { _all: true } }),
    ]);
    const people = [...new Set(rows.flatMap((r) => [r.reviewedById, r.authorId]).filter((id): id is string => Boolean(id)))];
    const users = people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true, email: true } }) : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name || u.email]));

    if (def.access.resource === 'submissions') {
      await writeViewAudit({ orgId: params.orgId, actorUserId: access.userId, action: 'website.entries.view', extra: { websiteId, feature, status, page } });
    }
    return NextResponse.json(
      {
        feature,
        data: rows.map(({ reviewedById, authorId, ...r }) => ({
          ...r,
          reviewedBy: reviewedById ? nameOf.get(reviewedById) ?? null : null,
          author: authorId ? nameOf.get(authorId) ?? null : null,
        })),
        counts: Object.fromEntries(STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?._count._all ?? 0])),
        pagination: { page, pageSize: PAGE_SIZE, total },
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  let body: { feature?: unknown; data?: unknown; tzOffset?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (typeof body.feature !== 'string' || !isEntryFeature(body.feature) || !isStaffFeature(body.feature)) {
    return NextResponse.json({ error: 'Only shifts, stops, updates and fact checks are posted here' }, { status: 400 });
  }
  const feature = body.feature;
  const def = ENTRY_FEATURES[feature];
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: def.access });
  if (!access.ok) return access.response;
  if (!isOffset(body.tzOffset)) return NextResponse.json({ error: 'tzOffset must be the author’s UTC offset in minutes' }, { status: 400 });
  if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) return NextResponse.json({ error: 'data must be an object' }, { status: 400 });

  const checked = checkStaffEntry(feature, body.data as Record<string, unknown>, body.tzOffset);
  if (!checked.ok) return NextResponse.json({ error: 'Check the form', issues: checked.issues }, { status: 400 });
  const websiteId = access.website!.id;

  try {
    const now = new Date();
    const entry = await prisma.capabilityEntry.create({
      data: {
        websiteId,
        feature,
        status: 'APPROVED',
        data: checked.data as Prisma.InputJsonValue,
        startsAt: checked.startsAt,
        authorId: access.userId,
        reviewedAt: now,
        reviewedById: access.userId,
      },
      select: STAFF_VIEW,
    });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.entries.create', extra: { websiteId, feature, entryId: entry.id } });
    const refreshed = await revalidateLiveFeed(websiteId, def.feed, {});
    if (!refreshed) logger.warn('Could not refresh a live feed on the live site', 'render', { websiteId, feed: def.feed });
    publishSoon(topics.site(websiteId).activity);
    return NextResponse.json({ entry, refreshed }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
