import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { domainsFromEnv, isServableSlug, resolveHost } from './lib/host';
import { checkPreviewToken, PREVIEW_COOKIE } from './lib/preview-token';
import { NO_SITE_PATH } from './lib/funnel';
import { getSiteState, statusFor, type StateTarget } from './lib/site-state';

/**
 * Every request is rewritten to an internal route by host, so no path can reach
 * another site's pages: /site/other-slug on jordan.<platform> becomes
 * /site/jordan/site/other-slug.
 *
 * Preview deployments get a single *.vercel.app host (multi-tenant preview URLs
 * are Enterprise-only), so outside production `?__site=<slug>` picks the site
 * and a cookie keeps it for relative links. Production ignores both.
 *
 * Release previews (<releaseId>.preview.<platform>) need a signed token from
 * the dashboard (PW-109). The link carries it once as ?token=; it moves into a
 * cookie for that host only and the URL is cleaned. Without a valid token the
 * answer is the same 404 as a release that does not exist. The check runs here,
 * before the page cache, so cached preview pages are never served ungated.
 */

const OVERRIDE_PARAM = '__site';
const OVERRIDE_COOKIE = 'cs_preview_site';

export async function proxy(request: NextRequest, event?: NextFetchEvent) {
  const allowOverride = process.env.VERCEL_ENV !== 'production';
  const url = request.nextUrl;

  // SEO-11: IndexNow proves we own a host by fetching /<key>.txt from it; every host answers.
  const indexNowKey = process.env.INDEXNOW_KEY?.trim();
  if (indexNowKey && /^[A-Za-z0-9-]{8,128}$/.test(indexNowKey) && url.pathname === `/${indexNowKey}.txt`) {
    return new NextResponse(indexNowKey, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
  }

  if (allowOverride && url.searchParams.has(OVERRIDE_PARAM)) {
    const slug = url.searchParams.get(OVERRIDE_PARAM) ?? '';
    const clean = url.clone();
    clean.searchParams.delete(OVERRIDE_PARAM);
    const res = NextResponse.redirect(clean);
    if (isServableSlug(slug)) {
      res.cookies.set(OVERRIDE_COOKIE, slug, { httpOnly: true, sameSite: 'lax', path: '/', secure: url.protocol === 'https:' });
    } else {
      res.cookies.delete(OVERRIDE_COOKIE);
    }
    return res;
  }

  const target = resolveHost(request.headers.get('host'), {
    ...domainsFromEnv(),
    allowOverride,
    override: request.cookies.get(OVERRIDE_COOKIE)?.value ?? null,
  });

  const path = url.pathname === '/' ? '' : url.pathname;
  const rewrite = (to: string) => {
    const dest = url.clone();
    dest.pathname = to;
    // PW-417: the page for an empty address is a page, so the 404 is set here.
    const res = NextResponse.rewrite(dest, to === '/no-site' ? { status: 404 } : undefined);
    if (allowOverride || target.kind === 'release-preview') {
      res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return res;
  };

  // PW-417: a platform subdomain with no site was sent here by its layout.
  if (url.pathname === NO_SITE_PATH) return rewrite('/no-site');

  // SEO-42: maintenance, suspension, takedown and moves answer with their own
  // status before any cached page (lib/site-state.ts). A failed lookup serves the page.
  const stateTarget: StateTarget | null =
    target.kind === 'site' ? { slug: target.slug } : target.kind === 'custom' ? { host: target.hostname } : null;
  if (stateTarget) {
    const decision = statusFor(await getSiteState(stateTarget, { background: (p) => event?.waitUntil(p) }));
    if (decision.kind === 'redirect') return NextResponse.redirect(new URL(`https://${decision.to}${url.pathname}${url.search}`), 308);
    if (decision.kind === 'status') {
      // A platform subdomain with nothing on it gets the platform's own page (PW-417).
      if (decision.page === 'none' && target.kind === 'site') return rewrite('/no-site');
      const dest = url.clone();
      dest.pathname = `/site-status/${decision.page}`;
      const res = NextResponse.rewrite(dest, { status: decision.status });
      if (decision.retryAfter) res.headers.set('Retry-After', String(decision.retryAfter));
      if (decision.status !== 503 || allowOverride) res.headers.set('X-Robots-Tag', 'noindex, nofollow');
      res.headers.set('Cache-Control', 'no-store');
      return res;
    }
  }

  switch (target.kind) {
    case 'legacy-site':
    case 'sites-apex': {
      // SEO-41: a permanent move, path and query kept, so links and rankings follow the site.
      const dest = new URL(`https://${target.to}${target.kind === 'legacy-site' ? url.pathname : '/'}${target.kind === 'legacy-site' ? url.search : ''}`);
      return NextResponse.redirect(dest, 308);
    }
    case 'site':
      return rewrite(`/site/${target.slug}${path}`);
    case 'release-preview': {
      const fromLink = url.searchParams.get('token');
      if (fromLink !== null) {
        const ttl = checkPreviewToken(fromLink, target.releaseId);
        if (ttl === null) return rewrite('/no-site');
        const clean = url.clone();
        clean.searchParams.delete('token');
        const res = NextResponse.redirect(clean);
        res.headers.set('X-Robots-Tag', 'noindex, nofollow');
        res.headers.set('Referrer-Policy', 'no-referrer');
        res.cookies.set(PREVIEW_COOKIE, fromLink, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: ttl });
        return res;
      }
      if (checkPreviewToken(request.cookies.get(PREVIEW_COOKIE)?.value, target.releaseId) === null) {
        return rewrite('/no-site');
      }
      const res = rewrite(`/preview/${target.releaseId}${path}`);
      res.headers.set('Cache-Control', 'private, no-store');
      return res;
    }
    case 'custom':
      return rewrite(`/domain/${target.hostname}${path}`);
    case 'platform':
      // apps/web owns this host, so only a DNS or project mix-up lands here.
      // A 404, not a redirect: redirecting to the same host would loop.
      return rewrite('/no-site');
    case 'deployment':
      return url.pathname === '/' ? rewrite('/deployment') : rewrite('/no-site');
    default:
      return rewrite('/no-site');
  }
}

export const config = {
  // robots.txt, sitemap.xml and cs-og/ resolve their own site from the host (lib/request-site).
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|cs-og/|cs-media/|cs-player\\.js|api/forms/|\\.well-known/).*)'],
};
