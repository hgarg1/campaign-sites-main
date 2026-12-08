import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Campaign website features for candidates",
  description: "Campaign website features for candidates: AI drafting, accessibility and quality checks, ActBlue, WinRed and Anedot donations, CRM sync and team review.",
  path: "/features",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
