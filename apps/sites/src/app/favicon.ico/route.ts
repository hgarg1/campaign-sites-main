import { isLive } from '../../lib/seo';
import { siteForRequest } from '../../lib/request-site';
import { logoDataUrl, siteIcon } from '../../lib/site-icon';

/**
 * SEO-7: /favicon.ico on a live site is its own icon (48×48 PNG; browsers and
 * crawlers that ask here read the type from the bytes). Pages link the
 * per-release icons. Anywhere else: 204 with a day of caching, because a 404
 * would render the not-found page on every browser's first visit.
 */
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { target, site } = await siteForRequest(req).catch(() => ({ target: null, site: null }));
  if (target && (target.kind === 'site' || target.kind === 'custom') && site && isLive(site)) {
    const logo = await logoDataUrl(site.release.spec, new URL(req.url).origin);
    return siteIcon(site.release.spec, 48, logo, { 'cache-control': 'public, max-age=86400' });
  }
  return new Response(null, { status: 204, headers: { 'cache-control': 'public, max-age=86400' } });
}
