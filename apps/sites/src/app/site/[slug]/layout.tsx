import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { NO_SITE_PATH } from '../../../lib/funnel';
import { getSiteBySlug } from '../../../lib/site-data';

/**
 * PW-417: a slug with no site goes to the page for an empty address, which
 * answers 404 (no-site/). It is a redirect, not notFound(), because a
 * not-found boundary above this layout would be carried in every campaign
 * page's payload, and that page sells the platform. A missing page on a site
 * that exists stops in the page, and this segment's not-found answers. The lookup is the
 * page's own cached fetch, so it costs nothing extra.
 */
export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!(await getSiteBySlug(slug)).found) redirect(NO_SITE_PATH);
  return <>{children}</>;
}
