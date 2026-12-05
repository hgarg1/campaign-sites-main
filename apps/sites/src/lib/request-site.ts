import { DEFAULT_PLATFORM_DOMAIN, resolveHost, type HostTarget } from './host';
import { getSiteByHost, getSiteBySlug, type LiveSite } from './site-data';

/**
 * PW-217: robots.txt, sitemap.xml and Open Graph images skip the proxy (they
 * are not pages), so they resolve their own site from the Host header with the
 * same rules. Release previews never get one: they are token-gated and noindex.
 */
export interface RequestSite {
  target: HostTarget;
  production: boolean;
  site: LiveSite | null;
}

export async function siteForRequest(req: Request): Promise<RequestSite> {
  const production = process.env.VERCEL_ENV === 'production';
  // The proxy's preview-override cookie (see proxy.ts), honoured only outside production.
  const cookie = /(?:^|;\s*)cs_preview_site=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1] ?? null;
  const target = resolveHost(req.headers.get('host'), {
    platformDomain: process.env.PLATFORM_DOMAIN || DEFAULT_PLATFORM_DOMAIN,
    allowOverride: !production,
    override: cookie ? decodeURIComponent(cookie) : null,
  });
  let site: LiveSite | null = null;
  if (target.kind === 'site') site = await getSiteBySlug(target.slug);
  else if (target.kind === 'custom') site = await getSiteByHost(target.hostname);
  return { target, production, site };
}

/** The host a request came in on, normalised as resolveHost does. */
export function requestHost(req: Request): string {
  return (req.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}
