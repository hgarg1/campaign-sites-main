import type { ReactNode } from 'react';
import { SpeedInsights } from '@vercel/speed-insights/next';
// Fonts for all seven design directions. @font-face is lazy, so a site only
// downloads the families its direction uses.
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/public-sans';
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/inter';
import '@fontsource-variable/fraunces/full.css';
import '@fontsource-variable/source-sans-3';
import '@fontsource-variable/newsreader/wght.css';
import '@fontsource-variable/newsreader/wght-italic.css';
import '@fontsource-variable/libre-franklin';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/inter-tight';
// Component styles in cascade order (STYLESHEETS in site-components).
import '@campaignsites/site-components/src/styles/fonts.css';
import '@campaignsites/site-components/src/styles/base.css';
import '@campaignsites/site-components/src/styles/sections.css';
import '@campaignsites/site-components/src/styles/cards.css';
import '@campaignsites/site-components/src/styles/layouts.css';
import '@campaignsites/site-components/src/styles/chrome.css';
import '@campaignsites/site-components/src/styles/directions.css';
import '@campaignsites/site-components/src/styles/motion.css';
import './notice.css';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>
        {children}
        {/* SEO-22: field Core Web Vitals, anonymous and cookieless (the privacy notice says so). */}
        <SpeedInsights />
      </body>
    </html>
  );
}
