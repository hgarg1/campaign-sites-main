import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_PLATFORM_DOMAIN, isServableSlug, resolveHost } from './lib/host';

/**
 * Every request is rewritten to an internal route by host, so no path can reach
 * another site's pages: /site/other-slug on jordan.<platform> becomes
 * /site/jordan/site/other-slug.
 *
 * Preview deployments get a single *.vercel.app host (multi-tenant preview URLs
 * are Enterprise-only), so outside production `?__site=<slug>` picks the site
 * and a cookie keeps it for relative links. Production ignores both.
 */

const OVERRIDE_PARAM = '__site';
const OVERRIDE_COOKIE = 'cs_preview_site';

export function proxy(request: NextRequest) {
  const platformDomain = process.env.PLATFORM_DOMAIN || DEFAULT_PLATFORM_DOMAIN;
  const allowOverride = process.env.VERCEL_ENV !== 'production';
  const url = request.nextUrl;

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
    platformDomain,
    allowOverride,
    override: request.cookies.get(OVERRIDE_COOKIE)?.value ?? null,
  });

  const path = url.pathname === '/' ? '' : url.pathname;
  const rewrite = (to: string) => {
    const dest = url.clone();
    dest.pathname = to;
    const res = NextResponse.rewrite(dest);
    if (allowOverride || target.kind === 'release-preview') {
      res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return res;
  };

  switch (target.kind) {
    case 'site':
      return rewrite(`/site/${target.slug}${path}`);
    case 'release-preview':
      return rewrite(`/preview/${target.releaseId}${path}`);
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
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|\\.well-known/).*)'],
};
