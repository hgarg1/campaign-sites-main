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
import { assetIdOf, mediaPath, parentSlug, withIssuePages, type Page, type SiteSpec } from '@campaignsites/site-spec';
import { sitesDomainFromEnv, type HostTarget } from './host';
import type { LiveSite } from './site-data';
import type { Decision } from './site-state';
import { archivedSpec } from './archived';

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

/** Home is `home` in image paths (an empty segment cannot be routed); an issue page's `/` is `~`. */
export function ogImagePath(releaseId: string, slug: string): string {
  return `/cs-og/${releaseId}/${(slug || 'home').replace('/', '~')}.png`;
}

export function slugFromOgFile(file: string): string | null {
  const m = /^([a-z0-9-]{1,40}(?:~[a-z0-9-]{1,60})?)\.png$/.exec(file);
  if (!m) return null;
  return m[1] === 'home' ? '' : m[1].replace('~', '/');
}

/**
 * A site with a release in normal mode, or archived (SEO-8: an ended campaign
 * stays readable and indexable): the only thing served and worth indexing.
 */
export function isLive(site: LiveSite): site is FoundSite & { release: NonNullable<FoundSite['release']> } {
  return site.found && (site.mode === 'NORMAL' || site.mode === 'ARCHIVED') && site.release !== null;
}

/**
 * The spec as served: an archived site without what asks visitors to act
 * (SEO-8), with a page for each issue that says enough (SEO-9), and the
 * footer credit when the campaign chose it (SEO-27).
 */
export function servedSpec(site: FoundSite & { release: NonNullable<FoundSite['release']> }): SiteSpec {
  const spec = withIssuePages(site.mode === 'ARCHIVED' ? archivedSpec(site.release.spec) : site.release.spec);
  return site.footerCredit && !site.testSite ? withFooterCredit(spec) : spec;
}

/** SEO-27: where the credit links. A plain link: it is not paid for, so it is not nofollow. */
export const CREDIT_LINK = { label: 'Site by CampaignSites', href: 'https://campaign-sites.com/' } as const;

function withFooterCredit(spec: SiteSpec): SiteSpec {
  const links = spec.chrome.footer.links.filter((l) => l.href !== CREDIT_LINK.href);
  return { ...spec, chrome: { ...spec.chrome, footer: { ...spec.chrome.footer, links: [...links, { ...CREDIT_LINK }] } } };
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
  const spec = servedSpec(site);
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

/** SEO-6: "Denver, CO" → locality and region; anything else is the locality. */
function postalAddress(city: string): JsonLd {
  const m = /^(.+?),\s*([A-Z]{2})$/.exec(city.trim());
  return { '@type': 'PostalAddress', addressLocality: m ? m[1] : city.trim(), ...(m ? { addressRegion: m[2] } : {}), addressCountry: 'US' };
}

/**
 * Campaign events on this page, as schema.org Events organised by the campaign.
 * SEO-6: events that have ended are left out (Google drops them anyway, and a
 * past event in the markup reads as stale); an all-day event gives its date only.
 */
function pageEvents(page: Page | null, origin: string, orgId: string, now: Date): JsonLd[] {
  if (!page) return [];
  const out: JsonLd[] = [];
  const today = now.toISOString().slice(0, 10);
  for (const section of page.sections) {
    if (section.type !== 'events') continue;
    for (const item of section.content.items) {
      const ends = item.end ?? item.start;
      const past = item.allDay ? ends.slice(0, 10) < today : Date.parse(ends) < now.getTime();
      if (past) continue;
      out.push({
        '@type': 'Event',
        name: item.title,
        startDate: item.allDay ? item.start.slice(0, 10) : item.start,
        ...(item.end ? { endDate: item.allDay ? item.end.slice(0, 10) : item.end } : {}),
        eventStatus: 'https://schema.org/EventScheduled',
        eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
        location: {
          '@type': 'Place',
          name: item.venue,
          ...(item.city ? { address: postalAddress(item.city) } : {}),
        },
        url: absolute(origin, item.href) ?? pageUrl(origin, page.slug),
        organizer: { '@id': orgId },
      });
    }
  }
  return out;
}

const PARTY_NAMES: Partial<Record<NonNullable<SiteSpec['site']['party']>, string>> = {
  DEMOCRAT: 'Democratic Party',
  REPUBLICAN: 'Republican Party',
  LIBERTARIAN: 'Libertarian Party',
  GREEN: 'Green Party',
};

/** An image URL search engines can fetch: uploaded assets through /cs-media, else an absolute URL. */
function imageUrl(origin: string, src: string | undefined): string | undefined {
  if (!src) return undefined;
  const id = assetIdOf(src);
  if (id) return `${origin}${mediaPath('/cs-media', { id, ratio: 'orig', fx: 50, fy: 50, width: 960, format: 'jpeg' })}`;
  return absolute(origin, src);
}

/** SEO-6: the candidate's portrait: the bio's photo, else the home hero's. */
function portrait(spec: SiteSpec): string | undefined {
  const all = spec.pages.flatMap((p) => p.sections);
  const bio = all.find((s) => s.type === 'bio' && (s.content as { media?: { src: string } }).media);
  const hero = spec.pages.find((p) => p.slug === '')?.sections.find((s) => s.type === 'hero' && (s.content as { media?: { src: string } }).media);
  return ((bio ?? hero)?.content as { media?: { src: string } } | undefined)?.media?.src;
}

export function structuredData(spec: SiteSpec, origin: string, page: Page | null, now = new Date()): JsonLd {
  const orgId = `${origin}/#campaign`;
  const personId = `${origin}/#candidate`;
  const sameAs = spec.chrome.footer.socials.map((s) => s.href);
  const logo = imageUrl(origin, spec.chrome.header.logo?.src);
  const image = imageUrl(origin, portrait(spec));
  const party = spec.site.party ? PARTY_NAMES[spec.site.party] : undefined;
  const homeDescription = spec.pages.find((p) => p.slug === '')?.description;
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
        // SEO-6: the campaign, and the party when the brief names one of the national parties.
        affiliation: party ? [{ '@id': orgId }, { '@type': 'PoliticalParty', name: party }] : { '@id': orgId },
        ...(image ? { image } : {}),
        ...(spec.site.jurisdiction ? { homeLocation: { '@type': 'Place', name: spec.site.jurisdiction } } : {}),
        ...(homeDescription ? { description: homeDescription } : {}),
        ...(sameAs.length ? { sameAs } : {}),
      },
      // SEO-6: where an inner page sits, for the breadcrumb in results.
      ...(page && page.slug
        ? [
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: spec.site.name, item: `${origin}/` },
                // SEO-9: an issue page sits under the Issues page.
                ...crumbParent(spec, page.slug).map((p) => ({ '@type': 'ListItem', position: 2, name: p.navLabel ?? p.title, item: pageUrl(origin, p.slug) })),
                { '@type': 'ListItem', position: parentSlug(page.slug) ? 3 : 2, name: page.navLabel ?? page.title, item: pageUrl(origin, page.slug) },
              ],
            },
          ]
        : []),
      ...pageEvents(page, origin, orgId, now),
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

function crumbParent(spec: SiteSpec, slug: string): Page[] {
  const parent = parentSlug(slug);
  const p = parent ? spec.pages.find((x) => x.slug === parent) : undefined;
  return p ? [p] : [];
}
