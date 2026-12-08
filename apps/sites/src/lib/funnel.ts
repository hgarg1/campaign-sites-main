import { DEFAULT_PLATFORM_DOMAIN } from './host';

/**
 * PW-417: links from renderer pages into the platform's sign-up, tagged so
 * the platform's analytics can tell what they brought in.
 */
export const FUNNEL = { utm_source: 'campaign-sites', utm_medium: 'renderer', utm_campaign: 'no-site' } as const;

export function platformOrigin(): string {
  return `https://${process.env.PLATFORM_DOMAIN || DEFAULT_PLATFORM_DOMAIN}`;
}

/** A platform page, tagged with where on the renderer page the link was, optionally at an anchor. */
export function funnelLink(path: string, content: string, anchor?: string): string {
  return `${platformOrigin()}${path}?${new URLSearchParams({ ...FUNNEL, utm_content: content })}${anchor ? `#${anchor}` : ''}`;
}

/**
 * Where a platform subdomain with no site is sent (site/[slug]/layout.tsx).
 * The proxy answers it on any host with the no-site page. A page slug cannot
 * contain "~", so no campaign page can ever have this path.
 */
export const NO_SITE_PATH = '/~no-site';
