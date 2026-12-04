import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Pricing",
  description: "Plans for campaigns of every size: Starter at $99 a month, Growth at $299 a month, and custom Enterprise and white-label options for parties.",
  path: "/pricing",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
