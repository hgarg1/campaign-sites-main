import { pageDescription } from './page-descriptions';
import { pageTitle, withSiteName } from './page-titles';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import {
  isLegalPageKind,
  isSystemPageKind,
  LEGAL_PAGES,
  pageHasVideo,
  PLAYER_SRC,
  rendererPage,
  SiteLegalPage,
  SitePage,
  SiteSystemPage,
  TEST_SITE_PAGES,
  type LegalPageKind,
  type RendererPageKind,
} from '@campaignsites/site-components';
import type { LiveData, Page, SiteSpec } from '@campaignsites/site-spec';
import { awaitsIdentity, canonicalOrigin, isLive, isThinPage, isTestSite, jsonLdText, ogImagePath, pageUrl, servedSpec, structuredData } from './seo';
import { TestSiteBanner, TestSiteDialog } from './test-site-notice';
import { iconPath } from './site-icon';
import { getPageLive, type LiveSite } from './site-data';
import { ArchivedBanner } from './archived';

const MODE_NOTICE = {
  MAINTENANCE: { title: 'We’ll be right back', body: 'This site is being updated. Please check back shortly.' },
  SUSPENDED: { title: 'This site is unavailable', body: 'This campaign site is not available right now.' },
  ARCHIVED: { title: 'This campaign has ended', body: 'Thank you to everyone who took part.' },
} as const;

/** The spec page for a request path: '' for home, one segment otherwise. */
export function findPage(spec: SiteSpec, path: string[] | undefined): Page | null {
  const parts = path ?? [];
  // SEO-9: issue pages are the only ones two segments deep (/issues/<issue>).
  if (parts.length > 2) return null;
  const slug = parts.join('/').toLowerCase();
  return spec.pages.find((p) => p.slug === slug) ?? null;
}

export type Resolved = { kind: 'page'; page: Page } | { kind: 'legal'; legal: LegalPageKind } | { kind: 'system'; system: RendererPageKind };

/**
 * A spec page; else the standard privacy/accessibility page, or where a sent
 * form lands (PW-116), when the site has no page at that path. On a test
 * site, /donate says donations are off (PW-416).
 */
export function resolvePage(spec: SiteSpec, path: string[] | undefined, opts: { testSite?: boolean } = {}): Resolved | null {
  const page = findPage(spec, path);
  if (page) return { kind: 'page', page };
  const slug = (path ?? []).length === 1 ? path![0].toLowerCase() : '';
  if (isLegalPageKind(slug)) return { kind: 'legal', legal: slug };
  if (opts.testSite && slug === TEST_SITE_PAGES['donations-off'].slug) return { kind: 'system', system: 'donations-off' };
  return isSystemPageKind(slug) ? { kind: 'system', system: slug } : null;
}

/**
 * PW-416: a test site links to no donation page. Every donate button falls
 * back to /donate (site-components useCtaHref and useDonate), which on a test
 * site says donations are off, so the site-wide and section-level links go.
 */
export function inertDonations(spec: SiteSpec): SiteSpec {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => k !== 'donateUrl').map(([k, x]) => [k, strip(x)]));
  };
  return { ...spec, integrations: { ...spec.integrations, donateUrl: undefined }, pages: strip(spec.pages) as SiteSpec['pages'] };
}

/** Title, description and slug for metadata, whichever kind of page it is. */
export function pageMeta(spec: SiteSpec, r: Resolved): { slug: string; title: string; description?: string } {
  // SEO-2: a page without a written description describes itself from its opening text.
  if (r.kind === 'page') return { slug: r.page.slug, title: r.page.title, description: pageDescription(r.page) };
  if (r.kind === 'legal') return { slug: r.legal, title: LEGAL_PAGES[r.legal].title };
  const p = rendererPage(r.system);
  return { slug: p.slug, title: p.title };
}

/** Render a resolved page, with the live feeds its sections read (PW-218). */
export function ResolvedPage({ spec, resolved, today, live = {} }: { spec: SiteSpec; resolved: Resolved; today: string; live?: LiveData }) {
  const context = { today, live };
  if (resolved.kind === 'page') {
    return (
      <>
        <SitePage spec={spec} page={resolved.page} context={context} />
        {/* PW-216: the click-to-load video player, only on pages with videos. */}
        {pageHasVideo(resolved.page) && <script src={PLAYER_SRC} async />}
      </>
    );
  }
  if (resolved.kind === 'legal') return <SiteLegalPage spec={spec} kind={resolved.legal} context={context} />;
  return <SiteSystemPage spec={spec} kind={resolved.system} context={context} />;
}

/** PW-407: `<meta name="cs-release" content="<releaseId>">` on every live page. */
export const RELEASE_META = 'cs-release';

/**
 * PW-415: a test site's pages say so in their title and link previews, and
 * tell crawlers not to index them or follow their links.
 */
export function testSiteMetadata(meta: Metadata): Metadata {
  const mark = (t: unknown) => (typeof t === 'string' && t ? `Test site: ${t}` : 'Test site');
  return {
    ...meta,
    title: mark(meta.title),
    robots: { index: false, follow: false },
    ...(meta.openGraph ? { openGraph: { ...meta.openGraph, title: mark(meta.openGraph.title) } } : {}),
    ...(meta.twitter ? { twitter: { ...meta.twitter, title: mark(meta.twitter.title) } } : {}),
  };
}

export function siteMetadata(site: LiveSite, path: string[] | undefined): Metadata {
  const meta = baseMetadata(site, path);
  if (isTestSite(site)) return testSiteMetadata(meta);
  // SEO-47: readable and followable, but not listed, until staff confirm the candidate.
  if (awaitsIdentity(site)) return { ...meta, robots: { index: false, follow: true } };
  return meta;
}

/** SEO-7: the site's own icon, per release, on its canonical origin. */
function siteIcons(origin: string, releaseId: string): Metadata['icons'] {
  const png = (size: 48 | 180 | 192) => ({ url: `${origin}${iconPath(releaseId, size)}`, sizes: `${size}x${size}`, type: 'image/png' });
  return { icon: [png(48), png(192)], apple: [png(180)] };
}

function baseMetadata(site: LiveSite, path: string[] | undefined): Metadata {
  if (!site.found) return { robots: { index: false } };
  if (!isLive(site)) {
    // SEO-42: the proxy answers 503 (maintenance, a short suspension) or 404 before this page
    // is reached. This is the fallback when its lookup failed: a noindex here would drop the
    // site for an outage, so only a site that is meant to be out of search says so.
    const title = MODE_NOTICE[site.mode as keyof typeof MODE_NOTICE]?.title;
    return site.mode === 'MAINTENANCE' || site.mode === 'SUSPENDED' ? { title } : { title, robots: { index: false } };
  }
  const spec = servedSpec(site);
  const resolved = resolvePage(spec, path, { testSite: isTestSite(site) });
  if (!resolved) return { robots: { index: false } };
  const page = pageMeta(spec, resolved);
  const origin = canonicalOrigin(site);
  const url = pageUrl(origin, page.slug);
  if (resolved.kind === 'system') {
    return {
      title: withSiteName(page.title, spec.site),
      alternates: { canonical: url },
      robots: { index: false },
      icons: siteIcons(origin, site.release.id),
      other: { [RELEASE_META]: site.release.id },
    };
  }
  // SEO-1: the home page is "{Name} for {Office}, {Place}", never "Home"; link previews
  // carry the same title, so a shared link names the candidate.
  const title = resolved.kind === 'page' ? pageTitle(spec, resolved.page) : withSiteName(page.title, spec.site);
  // PW-217: a branded image per page, on the canonical origin, keyed by release.
  const image = { url: `${origin}${ogImagePath(site.release.id, page.slug)}`, width: 1200, height: 630, alt: title };
  return {
    title,
    description: page.description,
    alternates: { canonical: url },
    // SEO-16: large image previews in Discover and image results (test sites override robots).
    // SEO-14: the standard legal pages, and a /vote page with no local facts, are the same on
    // every site: read and followed, never listed.
    robots: resolved.kind === 'legal' || (resolved.kind === 'page' && isThinPage(resolved.page)) ? { index: false, follow: true } : { 'max-image-preview': 'large' },
    openGraph: {
      title,
      description: page.description,
      url,
      siteName: spec.site.name,
      type: 'website',
      locale: spec.site.locale.replace('-', '_'),
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description: page.description, images: [image.url] },
    icons: siteIcons(origin, site.release.id),
    // PW-407: lets the monitor check that the live site serves the release the web app says is live.
    other: { [RELEASE_META]: site.release.id },
    // SEO-15: the campaign verifies its own domain with Google and Bing, on the home page.
    ...(page.slug === '' ? verificationMeta(site.verification) : {}),
  };
}

function verificationMeta(v: { google: string | null; bing: string | null } | undefined): Metadata {
  if (!v?.google && !v?.bing) return {};
  return { verification: { ...(v.google ? { google: v.google } : {}), ...(v.bing ? { other: { 'msvalidate.01': v.bing } } : {}) } };
}

/**
 * The live feeds the requested page of a live site reads (PW-218). Pages
 * without live sections cost nothing: no request leaves the renderer.
 */
export async function liveForSite(site: LiveSite, path: string[] | undefined): Promise<LiveData> {
  if (!site.found || site.mode !== 'NORMAL' || !site.release) return {};
  const resolved = resolvePage(site.release.spec, path);
  if (resolved?.kind !== 'page') return {};
  return getPageLive(resolved.page, { slug: site.slug }, site.websiteId);
}

/**
 * SEO-44: where a renamed page lives now, for an address that is not a page of
 * the live release. Only a target that is a page of that release counts.
 */
export function renamedTo(spec: SiteSpec, redirects: Record<string, string> | undefined, path: string[] | undefined): string | null {
  if (!redirects || path?.length !== 1) return null;
  const from = path[0].toLowerCase();
  const to = Object.hasOwn(redirects, from) ? redirects[from] : undefined;
  if (to === undefined || to === from) return null;
  if (to !== '' && !findPage(spec, [to])) return null;
  return `/${to}`;
}

export function SiteView({ site, path, live }: { site: LiveSite; path: string[] | undefined; live?: LiveData }) {
  if (!site.found) notFound();
  if (!isLive(site)) {
    const notice = MODE_NOTICE[site.mode as keyof typeof MODE_NOTICE] ?? MODE_NOTICE.SUSPENDED;
    return (
      <main className="notice">
        <h1>{notice.title}</h1>
        <p className="muted">{notice.body}</p>
      </main>
    );
  }
  const test = isTestSite(site);
  const archived = site.mode === 'ARCHIVED';
  const spec = test ? inertDonations(servedSpec(site)) : servedSpec(site);
  const resolved = resolvePage(spec, path, { testSite: test });
  if (!resolved) {
    const to = renamedTo(spec, site.redirects, path);
    if (to) permanentRedirect(to);
    notFound();
  }
  // PW-415: a test site describes no campaign to search engines.
  const ld = test ? null : structuredData(spec, canonicalOrigin(site), resolved.kind === 'page' ? resolved.page : null);
  // `today` drives countdowns; pages re-render hourly (see the route's revalidate).
  return (
    <>
      {test && <TestSiteBanner />}
      {/* SEO-8: an ended campaign stays readable, under this line. */}
      {archived && <ArchivedBanner />}
      {test && <TestSiteDialog />}
      {/* PW-217: the campaign, the candidate and this page's events, for search and link previews. */}
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(ld) }} />}
      <ResolvedPage spec={spec} resolved={resolved} today={new Date().toISOString().slice(0, 10)} live={live} />
    </>
  );
}
