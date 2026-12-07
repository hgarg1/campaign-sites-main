import { LIVE_FEEDS, type LiveFeed, type LiveFeedData, type LiveFeedDef } from '@campaignsites/site-spec';
import { loadWallFeed } from '@/lib/supporter-wall';
import { ENTRY_LOADERS } from '@/lib/entry-feeds';
import { loadDonationGoalFeed } from '@/lib/donation-goal-feed';

/**
 * PW-218: one loader per live feed. A loader reads the website's rows and
 * returns the feed's public projection; `loadLiveFeed` parses that against
 * the schema declared in site-spec, so a loader that starts returning an
 * extra field (a hash, an email, a reviewer) fails instead of publishing it.
 * The mapped type makes a new feed without a loader a compile error.
 */

export type LiveLoader<F extends LiveFeed> = (websiteId: string) => Promise<LiveFeedData<F>>;

export const LIVE_LOADERS: { [F in LiveFeed]: LiveLoader<F> } = {
  supporterWall: loadWallFeed,
  donationGoal: (websiteId) => loadDonationGoalFeed(websiteId),
  ...ENTRY_LOADERS,
};

export async function loadLiveFeed(feed: LiveFeed, websiteId: string): Promise<unknown> {
  const loader = (LIVE_LOADERS as Record<string, (id: string) => Promise<unknown>>)[feed];
  const def = (LIVE_FEEDS as Record<string, LiveFeedDef>)[feed];
  return def.schema.parse(await loader(websiteId));
}
