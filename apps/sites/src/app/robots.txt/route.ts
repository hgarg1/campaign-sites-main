import { robotsTxt } from '../../lib/seo';
import { siteForRequest } from '../../lib/request-site';
import { getSiteState, statusFor } from '../../lib/site-state';

/**
 * PW-217: per host. A live site on its production host (platform subdomain or
 * custom domain) may be crawled and names its sitemap; release previews,
 * deployment URLs, unknown hosts and every non-production deployment get
 * `Disallow: /`.
 *
 * SEO-42: a site in maintenance or a short suspension keeps its rules (its
 * pages answer 503); one that moved or was taken down lets crawlers in to see
 * the 308 or 410. A failed lookup answers 503, never a cached "Disallow: /":
 * Google retries a 5xx robots.txt and keeps its last good copy meanwhile.
 */
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  let body: string;
  try {
    const { target, production, site } = await siteForRequest(req);
    const stateTarget = target.kind === 'site' ? { slug: target.slug } : target.kind === 'custom' ? { host: target.hostname } : null;
    const decision = stateTarget && production ? statusFor(await getSiteState(stateTarget)) : null;
    body = robotsTxt({ target, production, site, decision });
  } catch {
    return new Response('Unavailable', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '300' },
    });
  }
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=600' },
  });
}
