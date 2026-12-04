import { ImageResponse } from 'next/og';

/**
 * /og: the default 1200×630 link-preview image for every marketing page.
 *
 * A route rather than the `opengraph-image` file convention so that pages can
 * reference one stable URL explicitly (see `DEFAULT_OG_IMAGE` in lib/seo.ts);
 * the convention's URL carries a build hash and is replaced, not inherited,
 * when a page sets its own `openGraph`. Rendered once at build time.
 */
export const dynamic = 'force-static';

export function GET() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px',
          backgroundImage: 'linear-gradient(135deg, #1d4ed8 0%, #7c3aed 100%)',
          color: 'white',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>CampaignSites</div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', fontSize: 80, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2 }}>
            Campaign websites in minutes, not weeks
          </div>
          <div style={{ display: 'flex', marginTop: 28, fontSize: 32, color: '#dbeafe' }}>
            Accessible · Party-neutral · You approve before anything goes live
          </div>
        </div>

        <div style={{ display: 'flex', fontSize: 28, color: '#c7d2fe' }}>campaign-sites.com</div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
