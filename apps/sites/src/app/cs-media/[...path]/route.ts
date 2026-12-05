import { parseMediaPath } from '@campaignsites/site-spec';

/**
 * PW-114: uploaded-image derivatives on every site host, at
 * /cs-media/<id>/<ratio>/<fx>-<fy>/<w>.<fmt>. The web app renders them; this
 * route forwards with the renderer secret and lets the CDN keep the answer for
 * a year (stored images never change, and the URL names the exact crop).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (!parseMediaPath(path)) return new Response('Not found', { status: 404 });
  const secret = process.env.RENDERER_SECRET;
  if (!secret) return new Response('Unavailable', { status: 503 });
  const origin = process.env.WEB_ORIGIN || 'https://campaign-sites.com';
  const upstream = await fetch(`${origin}/api/render/media/${path.map(encodeURIComponent).join('/')}`, {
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
      'cache-control': 'public, max-age=31536000, s-maxage=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
}
