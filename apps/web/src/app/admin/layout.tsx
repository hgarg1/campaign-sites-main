import { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getRequestSessionUser } from '@/lib/request-session';
import { MotionProvider } from '@/components/ui/MotionProvider';

export const metadata = {
  // The root layout's title template appends "· CampaignSites".
  title: 'Admin Portal',
  description: 'System administration dashboard for CampaignSites',
  robots: { index: false, follow: false },
};

// Every admin page is gated on a verified session, so none of this tree may be
// statically rendered.
export const dynamic = 'force-dynamic';

/**
 * Server-side authorization boundary for the admin portal.
 *
 * Middleware also redirects unauthenticated requests, but it runs on the edge
 * runtime where the node:crypto HMAC that signs session tokens is unavailable —
 * so it can only inspect cookies, never verify them. This layout is a server
 * component with database access, which makes it the first point where the
 * session is actually proven. API routes verify independently via requireAdmin.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await getRequestSessionUser();

  if (!user || user.role !== 'GLOBAL_ADMIN') {
    redirect('/login');
  }

  // SEO-29: framer's settings for the portal; the marketing pages do not load it.
  return <MotionProvider>{children}</MotionProvider>;
}
