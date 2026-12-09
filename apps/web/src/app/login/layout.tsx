import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';
import { MotionProvider } from '@/components/ui/MotionProvider';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Sign in",
  description: "Sign in to CampaignSites.",
  path: "/login",
  noindex: true,
});

export default function Layout({ children }: { children: ReactNode }) {
  // SEO-29: framer's settings for the portal; the marketing pages do not load it.
  return <MotionProvider>{children}</MotionProvider>;
}
