import { robotsTxt } from '../../lib/seo';
import { siteForRequest } from '../../lib/request-site';

/**
 * PW-217: per host. A live site on its production host (platform subdomain or
 * custom domain) may be crawled and names its sitemap; release previews,
 * deployment URLs, unknown hosts and every non-production deployment get
 * `Disallow: /`.
 */
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  let body: string;
  try {
    body = robotsTxt(await siteForRequest(req));
  } catch {
    // A failed lookup must not open the site to crawlers, nor close it for long.
    return new Response('User-agent: *\nDisallow: /\n', {
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=600' },
  });
}
