import { randomBytes } from 'node:crypto';

/** Website slugs become the default subdomain, so keep them DNS-label safe. */
export const SLUG_MAX_LENGTH = 48;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/**
 * Labels under the platform domain (campaign-sites.com) that a
 * campaign can never take: hosts we use or may use ("preview" is the release
 * preview zone, see docs/adr/0001-renderer-hosting-and-platform-domain.md), and
 * names people trust for mail, login or officialdom. apps/sites keeps its own
 * copy of the host rules; keep the two in step.
 */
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

/**
 * Reserved words, plus shapes that read as something else: punycode (`xn--`,
 * used for lookalike names) and double hyphens (Vercel's `tenant---project`
 * preview form).
 */
export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug) || slug.startsWith('xn--') || slug.includes('--');
}

export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, '');
}

export function isValidSlug(slug: string): boolean {
  return (
    slug.length > 0 &&
    slug.length <= SLUG_MAX_LENGTH &&
    SLUG_PATTERN.test(slug) &&
    !isReservedSlug(slug)
  );
}

/** `base` with a short random suffix, still within the length limit. */
export function withSuffix(base: string): string {
  const suffix = randomBytes(3).toString('hex');
  const head = base.slice(0, SLUG_MAX_LENGTH - suffix.length - 1).replace(/-+$/g, '');
  return head ? `${head}-${suffix}` : suffix;
}

/**
 * Candidates to try in order: the requested or derived slug, then suffixed
 * variants. Uniqueness is decided by the database insert, not by a pre-check,
 * so two concurrent creates cannot both pick the same slug. A reserved base
 * ("vote", "admin") is skipped, so its suffixed variants come first.
 */
export function slugCandidates(base: string, attempts = 5): string[] {
  const root = base || 'campaign';
  const suffixed = Array.from({ length: attempts - 1 }, () => withSuffix(root));
  return isValidSlug(root) ? [root, ...suffixed] : [...suffixed, withSuffix(root)];
}
