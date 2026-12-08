import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { getSiteByHost } from '../../../lib/site-data';

/**
 * PW-417: a domain with no site stops here, so domain/not-found.tsx answers
 * (neutral: the domain may be a reseller's). A missing page on a site that exists stops in
 * the page, and this segment's not-found answers instead. The lookup is the
 * page's own cached fetch, so it costs nothing extra.
 */
export default async function DomainLayout({ children, params }: { children: ReactNode; params: Promise<{ host: string }> }) {
  const { host } = await params;
  if (!(await getSiteByHost(decodeURIComponent(host))).found) notFound();
  return <>{children}</>;
}
