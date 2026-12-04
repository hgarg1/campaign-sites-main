import { notFound } from 'next/navigation';

/**
 * Custom domains are served only once their SiteDomain row is ACTIVE (PW-303).
 * Until that lookup exists, every custom host is a 404, so a domain pointed at
 * us by someone else never shows anything.
 */
export default function CustomDomain() {
  notFound();
}
