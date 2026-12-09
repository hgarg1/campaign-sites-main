import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/seo';
import { MotionProvider } from '@/components/ui/MotionProvider';

// The page is a client component and cannot export metadata, so it lives here.
export const metadata = pageMetadata({
  title: "Get started",
  description: "Set up your campaign site with a guided intake that creates your account and workspace and gives us what we need to draft your site.",
  path: "/get-started",
});

export default function Layout({ children }: { children: ReactNode }) {
  // SEO-29: framer's settings for the portal; the marketing pages do not load it.
  return <MotionProvider>{children}</MotionProvider>;
}
