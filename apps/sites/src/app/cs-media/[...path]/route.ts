import { parseMediaPath } from '@campaignsites/site-spec';
import { domainsFromEnv, resolveHost } from '@/lib/host';
import { mediaScope } from '@/lib/media-scope';

/**
 * PW-114: uploaded-image derivatives on every site host, at
 * /cs-media/<id>/<ratio>/<fx>-<fy>/<w>.<fmt>. The web app renders them; this
 * route forwards with the renderer secret and lets the CDN keep the answer for
 * a year (stored images never change, and the URL names the exact crop).
 *
 * ADD-2: it also says which site this host serves, and the web app answers only
 * for that site's own images. The CDN keys on host and path, so a cached copy
 * is never shared between sites.
 */
export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (!parseMediaPath(path)) return new Response('Not found', { status: 404 });
  const allowOverride = process.env.VERCEL_ENV !== 'production';
  const override = allowOverride ? (/(?:^|;\s*)cs_preview_site=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1] ?? null) : null;
  const target = resolveHost(req.headers.get('host'), { ...domainsFromEnv(), allowOverride, override });
  // SEO-41: an image address on the legacy host moves with its site, like its pages.
  if (target.kind === 'legacy-site') return Response.redirect(`https://${target.to}/cs-media/${path.map(encodeURIComponent).join('/')}`, 308);
  const scope = mediaScope(target);
  if (!scope) return new Response('Not found', { status: 404 });
  // A site chosen by the preview cookie must not be cached for visitors without it.
  const byCookie = target.kind === 'site' && target.via === 'override';
  const secret = process.env.RENDERER_SECRET;
  if (!secret) return new Response('Unavailable', { status: 503 });
  const origin = process.env.WEB_ORIGIN || 'https://campaign-sites.com';
  const upstream = await fetch(`${origin}/api/render/media/${path.map(encodeURIComponent).join('/')}?${scope}`, {
    headers: { authorization: `Bearer ${secret}` },
    cache: 'no-store',
  });
  if (!upstream.ok) {
    return new Response(upstream.status === 404 ? 'Not found' : 'Unavailable', {
      status: upstream.status === 404 ? 404 : 502,
      headers: { 'cache-control': 'no-store' },
    });
  }
  return new Response(upstream.body, {
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': byCookie ? 'private, no-store' : 'public, max-age=31536000, s-maxage=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
}
