import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Campaign website pricing: plans from $99 a month",
  description: "Campaign website pricing: Starter at $99 a month, Growth at $299 a month, and custom plans for parties and consultants. See what every plan includes.",
  path: "/pricing",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
