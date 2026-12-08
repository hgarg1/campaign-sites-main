import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Nonpartisan campaign website platform",
  description: "CampaignSites is a party-neutral, nonpartisan campaign website platform: every candidate and cause gets a secure site, so teams can focus on voters.",
  path: "/about",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
