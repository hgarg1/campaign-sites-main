import type { Metadata } from 'next';
import { getSiteByHost } from '@/lib/site-data';
import { liveForSite, SiteView, siteMetadata } from '@/lib/render-site';

/**
 * Custom domains. The web app answers only for hosts whose SiteDomain is
 * ACTIVE (PW-303 attaches and verifies them), so any other host is a 404.
 */
export const revalidate = 3600;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ host: string; path?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { host, path } = await params;
  return siteMetadata(await getSiteByHost(decodeURIComponent(host)), path);
}

export default async function DomainRoute({ params }: Props) {
  const { host, path } = await params;
  const site = await getSiteByHost(decodeURIComponent(host));
  return <SiteView site={site} path={path} live={await liveForSite(site, path)} />;
}
