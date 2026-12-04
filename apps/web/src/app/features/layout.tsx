import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Features",
  description: "Everything a campaign needs online: AI-assisted drafting, built-in accessibility and quality checks, fundraising and CRM integrations, and team workflows.",
  path: "/features",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
