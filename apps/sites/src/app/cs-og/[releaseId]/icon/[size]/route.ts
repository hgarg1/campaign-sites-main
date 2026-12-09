import { isLive } from '../../../../../lib/seo';
import { siteForRequest } from '../../../../../lib/request-site';
import { ICON_SIZES, logoDataUrl, siteIcon, type IconSize } from '../../../../../lib/site-icon';

/** SEO-7: the site's icon at one size, for one release (so cacheable for good). */
export const dynamic = 'force-dynamic';

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request, { params }: { params: Promise<{ releaseId: string; size: string }> }) {
  const { releaseId, size } = await params;
  const px = Number(size) as IconSize;
  if (!ICON_SIZES.includes(px)) return notFound();
  const { target, site } = await siteForRequest(req);
  if ((target.kind !== 'site' && target.kind !== 'custom') || !site || !isLive(site) || site.release.id !== releaseId) return notFound();
  const origin = new URL(req.url).origin;
  const logo = await logoDataUrl(site.release.spec, origin);
  return siteIcon(site.release.spec, px, logo, { 'cache-control': 'public, max-age=31536000, immutable' });
}
