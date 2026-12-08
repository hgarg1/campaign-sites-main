import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

export const metadata = {
  ...pageMetadata({
    title: 'Choose a new password',
    description: 'Set a new CampaignSites password.',
    path: '/reset-password',
    noindex: true,
  }),
  // The URL holds the reset token: never send it to another site as a Referer.
  referrer: 'no-referrer' as const,
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
