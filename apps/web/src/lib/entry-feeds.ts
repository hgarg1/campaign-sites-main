import { ENTRY_FEED_SIZE, type LiveFeed, type LiveFeedData } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { upcomingShifts } from '@/lib/entries';
import type { LiveLoader } from '@/lib/live-feeds';

/**
 * PW-220: the engagement pack's live feeds, read from `capability_entries`.
 * Counts never include rejected entries; lists hold only APPROVED rows and
 * only the public fields the feed declares (`loadLiveFeed` parses the result
 * against the strict schema in site-spec, so an extra field fails loudly).
 */

const RECEIVED = 'RECEIVED' as const;
type Data = Record<string, string | undefined>;
const iso = (d: Date | null | undefined, fallback: Date) => (d ?? fallback).toISOString();
const str = (v: string | undefined) => (v ? v : null);

async function countBy(websiteId: string, feature: string, by: 'ref' | 'facet'): Promise<Record<string, number>> {
  const rows = await prisma.capabilityEntry.groupBy({ by: [by], where: { websiteId, feature, status: RECEIVED }, _count: { _all: true } });
  return Object.fromEntries(rows.filter((r) => r[by]).map((r) => [r[by] as string, r._count._all]));
}

const count = (websiteId: string, feature: string) => prisma.capabilityEntry.count({ where: { websiteId, feature, status: RECEIVED } });

const approved = (websiteId: string, feature: string, take = ENTRY_FEED_SIZE) =>
  prisma.capabilityEntry.findMany({
    where: { websiteId, feature, status: 'APPROVED' },
    orderBy: [{ reviewedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take,
    select: { id: true, data: true, reply: true, createdAt: true, reviewedAt: true, startsAt: true },
  });

export const ENTRY_LOADERS: { [F in Exclude<LiveFeed, 'supporterWall' | 'donationGoal'>]: LiveLoader<F> } = {
  petition: async (websiteId) => ({ counts: await countBy(websiteId, 'petition', 'ref') }),
  pledge: async (websiteId) => ({ count: await count(websiteId, 'pledge') }),
  yardSign: async (websiteId) => ({ count: await count(websiteId, 'yardSign') }),
  rideToPolls: async (websiteId) => {
    const by = await countBy(websiteId, 'rideToPolls', 'facet');
    return { drivers: by.driver ?? 0, riders: by.rider ?? 0 };
  },
  issuePoll: async (websiteId) => {
    const rows = await prisma.capabilityEntry.groupBy({ by: ['ref', 'facet'], where: { websiteId, feature: 'issuePoll', status: RECEIVED }, _count: { _all: true } });
    const polls: LiveFeedData<'issuePoll'>['polls'] = {};
    for (const r of rows) {
      if (!r.ref || !r.facet) continue;
      const poll = (polls[r.ref] ??= { total: 0, counts: {} });
      poll.counts[r.facet] = r._count._all;
      poll.total += r._count._all;
    }
    return { polls };
  },
  neighborhoodConcerns: async (websiteId) => {
    const topics = await countBy(websiteId, 'neighborhoodConcern', 'facet');
    return { total: Object.values(topics).reduce((a, b) => a + b, 0), topics };
  },
  eventRsvp: async (websiteId) => {
    const rows = await prisma.capabilityEntry.groupBy({ by: ['ref'], where: { websiteId, feature: 'eventRsvp', status: RECEIVED }, _sum: { quantity: true } });
    return { events: Object.fromEntries(rows.filter((r) => r.ref).map((r) => [r.ref, { going: r._sum.quantity ?? 0 }])) };
  },
  volunteerShifts: async (websiteId) => ({ shifts: await upcomingShifts(websiteId) }),

  askCandidate: async (websiteId) => {
    // Only answered questions are public: approving one requires an answer.
    const rows = (await approved(websiteId, 'askCandidate')).filter((r) => r.reply);
    return {
      items: rows.map((r) => {
        const d = r.data as Data;
        return { id: r.id, question: d.question ?? '', name: d.name ?? '', town: str(d.town), answer: r.reply!, answeredAt: iso(r.reviewedAt, r.createdAt) };
      }),
    };
  },
  storyShare: async (websiteId) => ({
    items: (await approved(websiteId, 'storyShare')).map((r) => {
      const d = r.data as Data;
      return { id: r.id, name: d.name ?? '', town: str(d.town), topic: str(d.topic), title: d.title ?? '', story: d.story ?? '', approvedAt: iso(r.reviewedAt, r.createdAt) };
    }),
  }),
  communityEndorsers: async (websiteId) => {
    const [rows, total] = await Promise.all([
      approved(websiteId, 'communityEndorser', 60),
      prisma.capabilityEntry.count({ where: { websiteId, feature: 'communityEndorser', status: 'APPROVED' } }),
    ]);
    return {
      total,
      items: rows.map((r) => {
        const d = r.data as Data;
        return { id: r.id, name: d.name ?? '', role: str(d.role), town: str(d.town) };
      }),
    };
  },

  liveUpdates: async (websiteId) => ({
    items: (
      await prisma.capabilityEntry.findMany({
        where: { websiteId, feature: 'liveUpdate', status: 'APPROVED' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: ENTRY_FEED_SIZE,
        select: { id: true, data: true, createdAt: true },
      })
    ).map((r) => {
      const d = r.data as Data;
      return { id: r.id, title: str(d.title), body: d.body ?? '', href: str(d.href), postedAt: d.postedAt ?? r.createdAt.toISOString() };
    }),
  }),
  candidateToday: async (websiteId) => ({
    stops: (
      await prisma.capabilityEntry.findMany({
        // Stops from the last few hours stay up, so "where was Jordan this morning" still reads right.
        where: { websiteId, feature: 'candidateStop', status: 'APPROVED', startsAt: { gte: new Date(Date.now() - 3 * 3600_000) } },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: ENTRY_FEED_SIZE,
        select: { id: true, data: true },
      })
    ).map((r) => {
      const d = r.data as Data;
      return { id: r.id, start: d.start ?? '', place: d.place ?? '', note: str(d.note) };
    }),
  }),
  factCheck: async (websiteId) => ({
    items: (
      await prisma.capabilityEntry.findMany({
        where: { websiteId, feature: 'factCheck', status: 'APPROVED' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: ENTRY_FEED_SIZE,
        select: { id: true, data: true, createdAt: true },
      })
    ).map((r) => {
      const d = r.data as Data;
      return { id: r.id, claim: d.claim ?? '', fact: d.fact ?? '', source: str(d.source), postedAt: d.postedAt ?? r.createdAt.toISOString() };
    }),
  }),
};
