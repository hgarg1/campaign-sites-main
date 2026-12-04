/**
 * Which campaign site a request is for, decided from the Host header alone.
 * Pure and dependency-free so the proxy can run it on every request and tests
 * can cover it without Next.js. See docs/adr/0001-renderer-hosting-and-platform-domain.md.
 *
 *   <slug>.campaign-sites.harshit-garg.com                  → a campaign site
 *   <releaseId>.preview.campaign-sites.harshit-garg.com     → a release preview (token-gated, noindex)
 *   campaign-sites.harshit-garg.com                         → the platform app (another project)
 *   anything else                                           → a candidate custom domain
 */

export const DEFAULT_PLATFORM_DOMAIN = 'campaign-sites.harshit-garg.com';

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
  'campaign-sites', 'campaignsites', 'official', 'vote', 'elections', 'fec',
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
  const host = normalizeHost(rawHost);
  if (!host) return { kind: 'none' };

  if (host === platform) return { kind: 'platform' };

  const previewSuffix = `.preview.${platform}`;
  if (host.endsWith(previewSuffix)) {
    const label = host.slice(0, -previewSuffix.length);
    return RELEASE_ID_PATTERN.test(label) ? { kind: 'release-preview', releaseId: label } : { kind: 'none' };
  }

  const siteSuffix = `.${platform}`;
  if (host.endsWith(siteSuffix)) {
    const label = host.slice(0, -siteSuffix.length);
    // One label only: a.b.<platform> has no certificate and no meaning.
    return isServableSlug(label) ? { kind: 'site', slug: label, via: 'subdomain' } : { kind: 'none' };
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
