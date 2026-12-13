import type { Metadata } from 'next';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';
import { ToastProvider } from '@/components/admin/shared/ToastContext';
import { DialogsProvider } from '@/components/ui/Dialogs';
import { DEFAULT_DESCRIPTION, DEFAULT_OG_IMAGE, SITE_NAME, SITE_URL } from '@/lib/seo';

/*
 * Defaults only. There is deliberately no `alternates.canonical` here: a
 * canonical set at the root is inherited by every page that does not set its
 * own, which would point them all at the home page. Pages set theirs through
 * `pageMetadata()` in lib/seo.ts.
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `Campaign website builder for candidates · ${SITE_NAME}`,
    template: `%s · ${SITE_NAME}`,
  },
  description: DEFAULT_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'en_US',
    description: DEFAULT_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    description: DEFAULT_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE.url],
  },
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
    apple: [
      { url: '/apple-touch-icon.svg', type: 'image/svg+xml' },
    ],
  },
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'CampaignSites',
  },
  formatDetection: {
    telephone: false,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/*
         * Light is the only theme the application has: a handful of marketing
         * sections carry `dark:` variants, and nothing else does. Native inputs,
         * selects and scrollbars follow this, so it stays "light".
         */}
        <meta name="color-scheme" content="light" />
        <script
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            /*
             * No screen is ever switched to dark.
             *
             * An earlier build stored `theme: 'dark'` in localStorage, and the
             * script here used to honour it by adding `.dark` to <html> and
             * declaring a dark colour scheme. Nothing offers that choice any more,
             * yet browsers that kept the old value got near-white body text and
             * dark native inputs on white cards: headings that could not be read
             * on every screen. The stale value is cleared instead.
             */
            __html: `
              try {
                if (localStorage.getItem('theme') === 'dark') localStorage.removeItem('theme');
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body>
        {/* SEO-29: MotionProvider sits in the portal layouts and the modals that animate, not here. */}
        <ToastProvider>
          <DialogsProvider>{children}</DialogsProvider>
        </ToastProvider>
        <Analytics />
        {/* SEO-22: field Core Web Vitals. */}
        <SpeedInsights />
      </body>
    </html>
  );
}
