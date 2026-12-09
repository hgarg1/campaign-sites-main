import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// SEO-30: a popup a DNS provider returns to; never a search result. The page is a client component.
export const metadata = pageMetadata({
  title: 'Connecting your domain',
  description: 'Finishing the connection of a domain to CampaignSites.',
  path: '/domains/connect/callback',
  noindex: true,
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
