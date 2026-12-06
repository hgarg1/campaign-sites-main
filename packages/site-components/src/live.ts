import type { LiveFeed, LiveFeedData } from '@campaignsites/site-spec';
import { useSite } from '#site-context';

/**
 * PW-218: the data of one live feed, as the renderer loaded it for this page,
 * or undefined (gallery, editor, a preview of a site that is not live, or a
 * feed that could not be loaded). A live section must render a sensible empty
 * state for undefined.
 */
export function useLiveFeed<F extends LiveFeed>(feed: F): LiveFeedData<F> | undefined {
  return useSite().live[feed] as LiveFeedData<F> | undefined;
}
