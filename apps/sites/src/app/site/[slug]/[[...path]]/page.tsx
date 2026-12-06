import type { Metadata } from 'next';
import { getSiteBySlug } from '@/lib/site-data';
import { liveForSite, SiteView, siteMetadata } from '@/lib/render-site';

/**
 * <slug>.campaign-sites.com (the proxy rewrites here). Rendered on
 * first request, then served from cache: the data is tagged per site and the
 * page re-renders at most hourly so countdowns stay current.
 */
export const revalidate = 3600;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string; path?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, path } = await params;
  return siteMetadata(await getSiteBySlug(slug), path);
}

export default async function SiteRoute({ params }: Props) {
  const { slug, path } = await params;
  const site = await getSiteBySlug(slug);
  return <SiteView site={site} path={path} live={await liveForSite(site, path)} />;
}
