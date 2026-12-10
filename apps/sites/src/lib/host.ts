/**
 * Which campaign site a request is for, decided from the Host header alone.
 * Pure and dependency-free so the proxy can run it on every request and tests
 * can cover it without Next.js. See docs/adr/0001-renderer-hosting-and-platform-domain.md.
 *
 *   <slug>.<sites domain>                      → a campaign site
 *   <releaseId>.preview.<sites domain>         → a release preview (token-gated, noindex)
 *   <platform domain>                          → the platform app (another project)
 *   anything else                              → a candidate custom domain
 *
 * SEO-41 (ADR 0003): the sites domain is the platform domain unless
 * SITES_DOMAIN names another one. When it does, `<slug>.<platform domain>` is a
 * legacy address that redirects to `<slug>.<sites domain>`, and the sites
 * domain's own apex redirects to the platform.
 */

export const DEFAULT_PLATFORM_DOMAIN = 'campaign-sites.com';

/** The dashboard and marketing host (apps/web). */
export function platformDomainFromEnv(): string {
  return process.env.PLATFORM_DOMAIN || DEFAULT_PLATFORM_DOMAIN;
}

/** The domain campaign subdomains and previews live under (SEO-41). */
export function sitesDomainFromEnv(): string {
  return process.env.SITES_DOMAIN || platformDomainFromEnv();
}

/** Both domains, as resolveHost takes them. */
export function domainsFromEnv(): { platformDomain: string; sitesDomain: string } {
  return { platformDomain: platformDomainFromEnv(), sitesDomain: sitesDomainFromEnv() };
}

/** Same rules as apps/web/src/lib/website-slug.ts. Keep the two in step. */
export const SLUG_MAX_LENGTH = 48;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const RELEASE_ID_PATTERN = /^[a-z0-9]{20,32}$/; // cuid
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'www', 'app', 'api', 'admin', 'dashboard', 'portal', 'console',
  'preview', 'previews', 'staging', 'stage', 'dev', 'test', 'demo', 'sandbox',
  'auth', 'login', 'logout', 'signin', 'signup', 'sso', 'oauth', 'account', 'accounts', 'billing',
  'mail', 'email', 'smtp', 'imap', 'pop', 'mx', 'webmail', 'ns', 'ns1', 'ns2', 'dns',
  'cdn', 'static', 'assets', 'media', 'img', 'images', 'files', 'uploads',
  'status', 'docs', 'help', 'support', 'blog', 'news', 'about', 'legal', 'security',
  'domainconnect', 'autodiscover', 'autoconfig', 'well-known',
  'campaign-sites', 'campaignsites', 'renderer', 'official', 'vote', 'elections', 'fec',
  // team.<platform> sends our email (Resend); a site there would sit on our mail domain.
  'team', 'send',
]);

export function isServableSlug(slug: string): boolean {
  return (
    slug.length > 0 &&
    slug.length <= SLUG_MAX_LENGTH &&
    SLUG_PATTERN.test(slug) &&
    !RESERVED_SLUGS.has(slug) &&
    !slug.startsWith('xn--') &&
    !slug.includes('--')
  );
}

export type HostTarget =
  /** A campaign site on its platform subdomain, or chosen by the preview override. */
  | { kind: 'site'; slug: string; via: 'subdomain' | 'override' }
  /** SEO-41: `<slug>.<platform domain>` after sites moved to their own domain. Redirects to `to`. */
  | { kind: 'legacy-site'; slug: string; to: string }
  /** SEO-41: the bare sites domain, when it is not the platform domain. Redirects to the platform. */
  | { kind: 'sites-apex'; to: string }
  /** A release that is not live yet. Always noindex; PW-109 adds the signed token. */
  | { kind: 'release-preview'; releaseId: string }
  /** A host outside the platform domain: looked up in SiteDomain (ACTIVE only) by PW-105/PW-303. */
  | { kind: 'custom'; hostname: string }
  /** The platform's own host. Served by apps/web, so a request here was misrouted. */
  | { kind: 'platform' }
  /** A deployment URL (*.vercel.app, localhost) with no site chosen. */
  | { kind: 'deployment' }
  /** Malformed, reserved or too deep. Always a 404. */
  | { kind: 'none' };

export interface ResolveOptions {
  platformDomain?: string;
  /** Where campaign subdomains live (SEO-41). Defaults to the platform domain. */
  sitesDomain?: string;
  /** Slug from the preview override cookie. Honoured only when `allowOverride`. */
  override?: string | null;
  /** True on preview and local deployments, never in production. */
  allowOverride?: boolean;
}

/** Lower-case, drop the port and any trailing dot. Returns '' for junk. */
export function normalizeHost(raw: string | null | undefined): string {
  if (!raw) return '';
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[')) return ''; // IPv6 literal: never a site
  host = host.replace(/:\d+$/, '').replace(/\.$/, '');
  if (host.length > 253) return '';
  return host;
}

function isDeploymentHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    host.endsWith('.vercel.app')
  );
}

export function resolveHost(rawHost: string | null | undefined, opts: ResolveOptions = {}): HostTarget {
  const platform = normalizeHost(opts.platformDomain ?? DEFAULT_PLATFORM_DOMAIN);
  const sites = normalizeHost(opts.sitesDomain ?? platform) || platform;
  const host = normalizeHost(rawHost);
  if (!host) return { kind: 'none' };

  if (host === platform) return { kind: 'platform' };
  if (host === sites) return { kind: 'sites-apex', to: platform };

  const previewSuffix = `.preview.${sites}`;
  if (host.endsWith(previewSuffix)) {
    const label = host.slice(0, -previewSuffix.length);
    return RELEASE_ID_PATTERN.test(label) ? { kind: 'release-preview', releaseId: label } : { kind: 'none' };
  }

  const siteSuffix = `.${sites}`;
  if (host.endsWith(siteSuffix)) {
    const label = host.slice(0, -siteSuffix.length);
    // One label only: a.b.<platform> has no certificate and no meaning.
    return isServableSlug(label) ? { kind: 'site', slug: label, via: 'subdomain' } : { kind: 'none' };
  }

  if (sites !== platform && host.endsWith(`.${platform}`)) {
    // SEO-41: an address from before sites moved. Old previews are not carried over (their links expire anyway).
    const label = host.slice(0, -(platform.length + 1));
    return isServableSlug(label) ? { kind: 'legacy-site', slug: label, to: `${label}.${sites}` } : { kind: 'none' };
  }

  if (isDeploymentHost(host)) {
    if (opts.allowOverride && opts.override && isServableSlug(opts.override)) {
      return { kind: 'site', slug: opts.override, via: 'override' };
    }
    return { kind: 'deployment' };
  }

  // Bare IPv4 addresses are not custom domains.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { kind: 'none' };
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL_PATTERN.test(l))) return { kind: 'none' };
  return { kind: 'custom', hostname: host };
}
