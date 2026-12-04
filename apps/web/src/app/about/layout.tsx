import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "About",
  description: "CampaignSites is a party-neutral platform that gives every candidate and cause a modern, secure campaign website, so teams can focus on voters.",
  path: "/about",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
