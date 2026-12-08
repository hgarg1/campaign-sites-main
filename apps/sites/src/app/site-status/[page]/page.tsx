import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { StatusPage } from '../../../lib/site-state';

/**
 * SEO-42: what a campaign address shows while the proxy answers 503, 404 or
 * 410 for it (lib/site-state.ts). The status comes from the proxy, not from
 * here, so these pages are static. They name no campaign and no platform: the
 * address may be a campaign's own domain, or a reseller's.
 */
export const dynamic = 'force-static';
export const dynamicParams = false;

const PAGES: Record<StatusPage, { title: string; body: string; index: boolean }> = {
  // 503: search engines keep the site and come back; nothing here is indexed anyway.
  maintenance: { title: 'We’ll be right back', body: 'This site is being updated. Please check back shortly.', index: true },
  unavailable: { title: 'This site is unavailable', body: 'This campaign site is not available right now.', index: false },
  gone: { title: 'This site is no longer here', body: 'The campaign site that was at this address has been taken down.', index: false },
  none: { title: 'No site here', body: 'This address isn’t showing a site. If you’re looking for a campaign, check the address or ask the campaign for its link.', index: false },
};

export function generateStaticParams() {
  return Object.keys(PAGES).map((page) => ({ page }));
}

type Props = { params: Promise<{ page: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = PAGES[(await params).page as StatusPage];
  if (!p) return {};
  return { title: p.title, ...(p.index ? {} : { robots: { index: false, follow: false } }) };
}

export default async function SiteStatus({ params }: Props) {
  const p = PAGES[(await params).page as StatusPage];
  if (!p) notFound();
  return (
    <main className="notice">
      <h1>{p.title}</h1>
      <p className="muted">{p.body}</p>
    </main>
  );
}
