import { officeAndPlace } from '../../../../lib/page-titles';
import { ImageResponse } from 'next/og';
import { buildTheme } from '@campaignsites/site-components';
import { canonicalHost, isLive, servedSpec, slugFromOgFile } from '../../../../lib/seo';
import { pageMeta, resolvePage } from '../../../../lib/render-site';
import { siteForRequest } from '../../../../lib/request-site';

/**
 * PW-217: the Open Graph image of one page, 1200×630, in the site's theme
 * colors (brand band, accent rule, contrast-checked text). The URL carries the
 * release id, so an image never changes under its URL and can be cached for
 * good; a publish gives pages new image URLs. Only live sites on their own
 * hosts get images (never release previews).
 *
 * The typeface is the image renderer's default: the site fonts ship as woff2,
 * which the renderer cannot read.
 */
export const dynamic = 'force-dynamic';

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

type Params = { params: Promise<{ releaseId: string; file: string }> };

export async function GET(req: Request, { params }: Params) {
  const { releaseId, file } = await params;
  const slug = slugFromOgFile(file);
  if (slug === null) return notFound();

  const { target, site } = await siteForRequest(req);
  if ((target.kind !== 'site' && target.kind !== 'custom') || !site || !isLive(site)) return notFound();
  if (site.release.id !== releaseId) return notFound();

  const spec = servedSpec(site);
  const resolved = resolvePage(spec, slug ? slug.split('/') : undefined);
  if (!resolved || resolved.kind === 'system') return notFound();
  const page = pageMeta(spec, resolved);

  const theme = buildTheme(spec.theme);
  const direction = spec.theme.direction;
  const minimal = direction === 'modern-minimal';
  // The paper and the dark page are the look of these directions: keep them on the card.
  const onSurface = minimal || direction === 'newsprint' || direction === 'cinematic';
  const band = onSurface ? theme.contexts.surface : theme.contexts.brand;
  const loud = direction === 'bold-grassroots' || direction === 'swiss';
  const headline = slug ? page.title : spec.site.candidateName;
  const kicker = slug ? spec.site.name : officeAndPlace(spec.site);
  const footer = slug ? `${spec.site.candidateName} for ${spec.site.office}` : spec.site.name;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: band.bg,
          color: band.fg,
          padding: '72px 80px',
          borderLeft: `24px solid ${theme.palette.accent}`,
        }}
      >
        <div style={{ display: 'flex', fontSize: 30, letterSpacing: 2, textTransform: 'uppercase', color: band.muted }}>
          {kicker}
        </div>
        <div
          style={{
            display: 'flex',
            fontSize: headline.length > 40 ? 64 : 84,
            fontWeight: 800,
            lineHeight: 1.05,
            textTransform: loud ? 'uppercase' : 'none',
            color: minimal ? theme.palette.brandText : band.fg,
          }}
        >
          {headline}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 28 }}>
          <div style={{ display: 'flex' }}>{footer}</div>
          <div style={{ display: 'flex', color: band.muted }}>{canonicalHost(site)}</div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: { 'cache-control': 'public, max-age=86400, s-maxage=31536000, immutable' },
    },
  );
}
