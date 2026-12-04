import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Contact",
  description: "Tell us your timeline, team size and priorities, and we'll map the fastest path to a live, secure campaign website.",
  path: "/contact",
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
