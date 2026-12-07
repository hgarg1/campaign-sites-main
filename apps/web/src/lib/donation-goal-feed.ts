/**
 * PW-414: the `donationGoal` live feed. Totals come only from contribution
 * events the processors' webhooks delivered (PW-404), for each goal on the
 * live release, keyed by the goal's start date (`goalKey`).
 *
 * The data counts as available only when every fundraising integration the
 * site uses (its own, else its org's) has a webhook that has delivered
 * something in the last 30 days, and none of them has failing credentials.
 * Otherwise the feed says `unavailable` and the section hides itself: a stale
 * or partial total is worse than none on a page asking for money.
 *
 * Raised is in whole dollars, net of refunds, voids and chargebacks, never
 * below zero. Donors are distinct donor emails among donations (a donation
 * without an email counts once). A start date is midnight UTC.
 */
import { Prisma } from '@prisma/client';
import { goalKey, type LiveFeedData } from '@campaignsites/site-spec';
import { effectiveIntegrations } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';

export const STALE_AFTER_MS = 30 * 86_400_000;
const MAX_GOALS = 8;

type Feed = LiveFeedData<'donationGoal'>;

/** The start-date keys of the donation goals on a release's pages. */
export function goalKeys(spec: unknown): string[] {
  const pages = (spec as { pages?: Array<{ sections?: Array<{ type?: string; content?: { since?: string } }> }> } | null)?.pages ?? [];
  const keys = new Set<string>();
  for (const p of pages) for (const s of p.sections ?? []) if (s.type === 'donationGoal' && keys.size < MAX_GOALS) keys.add(goalKey(s.content ?? {}));
  return [...keys];
}

/** Whether the site's fundraising data can be trusted now, and which integrations it comes through. */
export async function goalSources(websiteId: string, now = new Date()): Promise<{ siteIds: string[]; orgIds: string[] } | null> {
  const rows = await effectiveIntegrations(websiteId, { type: 'FUNDRAISING' });
  if (!rows.length) return null;
  const siteIds = rows.filter((r) => r.source === 'website').map((r) => r.id);
  const orgIds = rows.filter((r) => r.source === 'organization').map((r) => r.id);
  const select = { webhookKeyHash: true, webhookLastEventAt: true, healthStatus: true } as const;
  const hooks = [
    ...(siteIds.length ? await prisma.integration.findMany({ where: { id: { in: siteIds } }, select }) : []),
    ...(orgIds.length ? await prisma.organizationIntegration.findMany({ where: { id: { in: orgIds } }, select }) : []),
  ];
  const fresh = (h: (typeof hooks)[number]) =>
    Boolean(h.webhookKeyHash) && h.webhookLastEventAt !== null && h.webhookLastEventAt.getTime() > now.getTime() - STALE_AFTER_MS && h.healthStatus !== 'failing';
  return hooks.length === rows.length && hooks.every(fresh) ? { siteIds, orgIds } : null;
}

export async function loadDonationGoalFeed(websiteId: string, now = new Date()): Promise<Feed> {
  const asOf = now.toISOString();
  const unavailable: Feed = { status: 'unavailable', asOf, totals: {} };
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { liveRelease: { select: { spec: true } } } });
  const keys = goalKeys(site?.liveRelease?.spec);
  if (!keys.length) return unavailable;
  const sources = await goalSources(websiteId, now);
  if (!sources) return unavailable;

  const from = [
    ...(sources.siteIds.length ? [Prisma.sql`"integrationId" IN (${Prisma.join(sources.siteIds)})`] : []),
    ...(sources.orgIds.length ? [Prisma.sql`"orgIntegrationId" IN (${Prisma.join(sources.orgIds)})`] : []),
  ];
  const totals: Feed['totals'] = {};
  for (const key of keys) {
    const since = key === 'all' ? new Date(0) : new Date(`${key}T00:00:00.000Z`);
    if (Number.isNaN(since.getTime())) continue;
    const [row] = await prisma.$queryRaw<Array<{ cents: bigint | null; donors: bigint }>>`
      SELECT
        SUM(CASE WHEN kind = 'donation' THEN "amountCents"
                 WHEN kind IN ('refund', 'void', 'chargeback') THEN -ABS("amountCents")
                 ELSE 0 END)::bigint AS cents,
        COUNT(DISTINCT CASE WHEN kind = 'donation' THEN COALESCE(LOWER("donorEmail"), id) END)::bigint AS donors
      FROM contribution_events
      WHERE (${Prisma.join(from, ' OR ')})
        AND "amountCents" IS NOT NULL
        AND COALESCE("occurredAt", "receivedAt") >= ${since}`;
    const cents = Number(row?.cents ?? 0);
    totals[key] = { raised: Math.max(0, Math.floor(cents / 100)), donors: Number(row?.donors ?? 0) };
  }
  return { status: 'ok', asOf, totals };
}
