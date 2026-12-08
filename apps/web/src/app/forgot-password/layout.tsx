import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: 'Forgot password',
  description: 'Get a link to reset your CampaignSites password.',
  path: '/forgot-password',
  noindex: true,
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
