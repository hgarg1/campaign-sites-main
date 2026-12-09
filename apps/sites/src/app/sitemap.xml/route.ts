import { awaitsIdentity, canonicalHost, isIndexableHost, isLive, isTestSite, sitemapXml } from '../../lib/seo';
import { requestHost, siteForRequest } from '../../lib/request-site';
import { getSiteState, statusFor } from '../../lib/site-state';

/**
 * PW-217: the live release's pages on the canonical origin. On another host of
 * the same site the sitemap redirects to the canonical one, so every URL in it
 * is on the host that serves it.
 */
export const dynamic = 'force-dynamic';

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request) {
  const { target, production, site } = await siteForRequest(req);
  // SEO-41: a moved site's old address points crawlers at the new sitemap.
  if (target.kind === 'legacy-site') return Response.redirect(`https://${target.to}/sitemap.xml`, 308);
  if (!site || !isIndexableHost(target, production) || isTestSite(site) || awaitsIdentity(site)) return notFound();
  if (!isLive(site)) {
    // SEO-42: in maintenance or a short suspension the site is coming back: say so, do not 404.
    const d = site.found && site.mode !== 'NORMAL' ? statusFor(await getSiteState({ slug: site.slug })) : null;
    if (d?.kind === 'status' && d.status === 503) {
      return new Response('Unavailable', { status: 503, headers: { 'retry-after': String(d.retryAfter ?? 3600), 'cache-control': 'no-store' } });
    }
    return notFound();
  }
  const canonical = canonicalHost(site);
  if (requestHost(req) !== canonical) {
    return Response.redirect(`https://${canonical}/sitemap.xml`, 308);
  }
  return new Response(sitemapXml(site), {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=600' },
  });
}
