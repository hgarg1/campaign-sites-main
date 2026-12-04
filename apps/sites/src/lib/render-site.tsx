import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SitePage } from '@campaignsites/site-components';
import type { Page, SiteSpec } from '@campaignsites/site-spec';
import { DEFAULT_PLATFORM_DOMAIN } from './host';
import type { LiveSite } from './site-data';

const MODE_NOTICE = {
  MAINTENANCE: { title: 'We’ll be right back', body: 'This site is being updated. Please check back shortly.' },
  SUSPENDED: { title: 'This site is unavailable', body: 'This campaign site is not available right now.' },
  ARCHIVED: { title: 'This campaign has ended', body: 'Thank you to everyone who took part.' },
} as const;

/** The spec page for a request path: '' for home, one segment otherwise. */
export function findPage(spec: SiteSpec, path: string[] | undefined): Page | null {
  const parts = path ?? [];
  if (parts.length > 1) return null;
  const slug = (parts[0] ?? '').toLowerCase();
  return spec.pages.find((p) => p.slug === slug) ?? null;
}

function canonicalHost(site: Extract<LiveSite, { found: true }>): string {
  const platform = process.env.PLATFORM_DOMAIN || DEFAULT_PLATFORM_DOMAIN;
  return site.primaryHost ?? `${site.slug}.${platform}`;
}

export function siteMetadata(site: LiveSite, path: string[] | undefined): Metadata {
  if (!site.found) return { robots: { index: false } };
  if (!site.release) return { title: MODE_NOTICE[site.mode as keyof typeof MODE_NOTICE]?.title, robots: { index: false } };
  const spec = site.release.spec;
  const page = findPage(spec, path);
  if (!page) return { robots: { index: false } };
  const url = `https://${canonicalHost(site)}/${page.slug}`;
  return {
    title: page.slug ? `${page.title} | ${spec.site.name}` : page.title,
    description: page.description,
    alternates: { canonical: url },
    openGraph: { title: page.title, description: page.description, url, siteName: spec.site.name, type: 'website' },
  };
}

export function SiteView({ site, path }: { site: LiveSite; path: string[] | undefined }) {
  if (!site.found) notFound();
  if (site.mode !== 'NORMAL' || !site.release) {
    const notice = MODE_NOTICE[site.mode as keyof typeof MODE_NOTICE] ?? MODE_NOTICE.SUSPENDED;
    return (
      <main className="notice">
        <h1>{notice.title}</h1>
        <p className="muted">{notice.body}</p>
      </main>
    );
  }
  const spec = site.release.spec;
  const page = findPage(spec, path);
  if (!page) notFound();
  // `today` drives countdowns; pages re-render hourly (see the route's revalidate).
  return <SitePage spec={spec} page={page} context={{ today: new Date().toISOString().slice(0, 10) }} />;
}
