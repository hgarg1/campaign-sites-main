/**
 * SEO-41 (docs/adr/0003-campaign-sites-domain.md): where campaign sites live.
 *
 * The platform domain (PLATFORM_DOMAIN) is the dashboard and marketing site.
 * The sites domain (SITES_DOMAIN) is where `<slug>.` subdomains and release
 * previews are served. They are the same until SITES_DOMAIN is set; the
 * renderer then redirects `<slug>.<platform domain>` to `<slug>.<sites domain>`.
 * Keep in step with apps/sites/src/lib/host.ts.
 */
export function platformDomain(): string {
  return process.env.PLATFORM_DOMAIN || 'campaign-sites.com';
}

export function sitesDomain(): string {
  return process.env.SITES_DOMAIN || platformDomain();
}

/** A site's address on the sites domain, before any custom domain. */
export function platformSiteHost(slug: string): string {
  return `${slug}.${sitesDomain()}`;
}

/** The host a release preview is served on. */
export function previewHost(releaseId: string): string {
  return `${releaseId}.preview.${sitesDomain()}`;
}

/** The domains a campaign cannot connect as its own (they are ours). */
export function reservedDomains(): string[] {
  return [...new Set([platformDomain(), sitesDomain()])];
}
