import { PLAYER_SCRIPT } from '@campaignsites/site-components';

/**
 * PW-216: the click-to-load video player, the one script a campaign page may
 * load (only pages with a video section do). Pages link it with a content
 * hash (PLAYER_SRC), so it can be cached for a year.
 */
export const dynamic = 'force-static';

export function GET() {
  return new Response(PLAYER_SCRIPT, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}
