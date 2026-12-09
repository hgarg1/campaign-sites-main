/**
 * PW-217: what makes a page share-ready. Pure functions (no Next.js), so the
 * rules are tested directly:
 *   - canonical origin: the primary custom domain, else <slug>.<platform>
 *   - structured data: the campaign (Organization), the candidate (Person)
 *     and the page's campaign events (Event), as one JSON-LD graph
 *   - robots.txt and sitemap.xml per host: only a live site on its production
 *     host is crawlable; previews, deployments and unknown hosts never are
 *   - the Open Graph image path, keyed by release so it can be cached for good
 */
import type { Page, SiteSpec } from '@campaignsites/site-spec';
import { sitesDomainFromEnv, type HostTarget } from './host';
import type { LiveSite } from './site-data';
import type { Decision } from './site-state';

type FoundSite = Extract<LiveSite, { found: true }>;

export function canonicalHost(site: FoundSite, sitesDomain = sitesDomainFromEnv()): string {
  return site.primaryHost ?? `${site.slug}.${sitesDomain}`;
}

export function canonicalOrigin(site: FoundSite, sitesDomain?: string): string {
  return `https://${canonicalHost(site, sitesDomain)}`;
}

export function pageUrl(origin: string, slug: string): string {
  return `${origin}/${slug}`;
}

/** Home is `home` in image paths (an empty segment cannot be routed). */
export function ogImagePath(releaseId: string, slug: string): string {
  return `/cs-og/${releaseId}/${slug || 'home'}.png`;
}

export function slugFromOgFile(file: string): string | null {
  const m = /^([a-z0-9-]{1,40})\.png$/.exec(file);
  if (!m) return null;
  return m[1] === 'home' ? '' : m[1];
}

/** A live site, in normal mode, with a release: the only thing worth indexing. */
export function isLive(site: LiveSite): site is FoundSite & { release: NonNullable<FoundSite['release']> } {
  return site.found && site.mode === 'NORMAL' && site.release !== null;
}

/**
 * PW-415: a test site may be crawled, so that crawlers see its noindex and drop
 * anything already indexed (a robots.txt block would hide the noindex from
 * them), but it names no sitemap and has none.
 */
export function isTestSite(site: LiveSite | null): boolean {
  return !!site && site.found && site.testSite === true;
}

/** SEO-47: a new site whose candidate staff have not confirmed yet stays out of search. */
export function awaitsIdentity(site: LiveSite | null): boolean {
  return !!site && site.found && site.identityPending === true;
}

const TEST_SITE_ROBOTS = 'User-agent: *\nAllow: /\n';

/** Only real sites on real hosts, and only in production, may be crawled. */
export function isIndexableHost(target: HostTarget, production: boolean): boolean {
  if (!production) return false;
  return (target.kind === 'site' && target.via === 'subdomain') || target.kind === 'custom';
}

const DISALLOW_ALL = 'User-agent: *\nDisallow: /\n';
const ALLOW_ALL = 'User-agent: *\nAllow: /\n';

export function robotsTxt(input: { target: HostTarget; production: boolean; site: LiveSite | null; decision?: Decision | null }): string {
  const { target, production, site, decision } = input;
  // SEO-41: an old address of a moved site lets crawlers in, so they see its pages redirect.
  if (production && target.kind === 'legacy-site') return ALLOW_ALL;
  if (!isIndexableHost(target, production)) return DISALLOW_ALL;
  // SEO-42: a site that moved, or was taken down, lets crawlers in to see the 308 or the 410.
  // A "Disallow: /" would hide that, and leave its pages indexed with no snippet.
  if (decision?.kind === 'redirect' || (decision?.kind === 'status' && decision.status !== 503 && decision.page !== 'none')) return ALLOW_ALL;
  if (!site || !site.found) return DISALLOW_ALL;
  if (isTestSite(site)) return TEST_SITE_ROBOTS;
  // Live, or in maintenance or a short suspension (503s): crawling carries on as normal.
  // Pages a sent form lands on are noindex already; keeping crawlers off them saves the crawl.
  return [
    'User-agent: *',
    'Allow: /',
    // SEO-16: `$` matches the page alone, so /thanksgiving-rally stays crawlable.
    'Disallow: /thanks$',
    'Disallow: /message-received$',
    'Disallow: /form-problem$',
    'Disallow: /api/',
    '',
    `Sitemap: ${canonicalOrigin(site)}/sitemap.xml`,
    '',
  ].join('\n');
}

function xmlEscape(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
}

/** Every page of the live release, plus the standard legal pages the site does not replace. */
/**
 * SEO-14: a /vote page whose only official source is Vote.gov says what every
 * other campaign's /vote page says. It stays readable, but out of the index,
 * until it carries local facts (a state or county election office link).
 */
export function isThinPage(page: Page): boolean {
  if (page.slug !== 'vote') return false;
  const external: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (/^https?:\/\//i.test(v)) external.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(page.sections);
  return external.every((href) => /^https?:\/\/(www\.)?vote\.gov(\/|$)/i.test(href));
}

export function sitemapXml(site: FoundSite & { release: NonNullable<FoundSite['release']> }): string {
  const origin = canonicalOrigin(site);
  const spec = site.release.spec;
  const lastmod = site.release.createdAt ? site.release.createdAt.slice(0, 10) : null;
  // SEO-14: the standard privacy and accessibility pages are the same on every site, and a
  // /vote page with no local facts is thin; both are noindex and stay out of the sitemap.
  const slugs = spec.pages.filter((p) => !isThinPage(p)).map((p) => p.slug);
  const urls = slugs.map(
    (slug) =>
      `  <url><loc>${xmlEscape(pageUrl(origin, slug))}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

function absolute(origin: string, href: string | undefined): string | undefined {
  if (!href) return undefined;
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith('/')) return `${origin}${href}`;
  return undefined;
}

type JsonLd = Record<string, unknown>;

/** Campaign events on this page, as schema.org Events organised by the campaign. */
function pageEvents(page: Page | null, origin: string, orgId: string): JsonLd[] {
  if (!page) return [];
  const out: JsonLd[] = [];
  for (const section of page.sections) {
    if (section.type !== 'events') continue;
    for (const item of section.content.items) {
      out.push({
        '@type': 'Event',
        name: item.title,
        startDate: item.start,
        ...(item.end ? { endDate: item.end } : {}),
        eventStatus: 'https://schema.org/EventScheduled',
        eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
        location: {
          '@type': 'Place',
          name: item.venue,
          ...(item.city ? { address: item.city } : {}),
        },
        url: absolute(origin, item.href) ?? pageUrl(origin, page.slug),
        organizer: { '@id': orgId },
      });
    }
  }
  return out;
}

export function structuredData(spec: SiteSpec, origin: string, page: Page | null): JsonLd {
  const orgId = `${origin}/#campaign`;
  const personId = `${origin}/#candidate`;
  const sameAs = spec.chrome.footer.socials.map((s) => s.href);
  const logo = absolute(origin, spec.chrome.header.logo?.src);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': orgId,
        name: spec.site.name,
        url: `${origin}/`,
        ...(logo ? { logo } : {}),
        ...(sameAs.length ? { sameAs } : {}),
        ...(spec.site.contactEmail ? { email: spec.site.contactEmail } : {}),
      },
      {
        '@type': 'Person',
        '@id': personId,
        name: spec.site.candidateName,
        jobTitle: `Candidate for ${spec.site.office}`,
        url: `${origin}/`,
        affiliation: { '@id': orgId },
        ...(sameAs.length ? { sameAs } : {}),
      },
      ...pageEvents(page, origin, orgId),
    ],
  };
}

/** JSON for a <script type="application/ld+json">, safe against closing the script early. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}
