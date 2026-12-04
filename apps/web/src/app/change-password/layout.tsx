import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Change password",
  description: "Change your CampaignSites password.",
  path: "/change-password",
  noindex: true,
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
