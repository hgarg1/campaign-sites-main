import { ImageResponse } from 'next/og';
import { buildTheme } from '@campaignsites/site-components';
import { assetIdOf, mediaPath, type SiteSpec } from '@campaignsites/site-spec';

/**
 * SEO-7: each site's own icon, for browser tabs and for search results (Google
 * shows a favicon of at least 48×48 next to every result). The campaign's logo
 * when it has one we can read, else the candidate's initials in the site's
 * brand colors. Served per release under /cs-og/<release>/icon/<size>, so it can
 * be cached for good, and at /favicon.ico for clients that ask there.
 */
export const ICON_SIZES = [48, 180, 192] as const;
export type IconSize = (typeof ICON_SIZES)[number];

export const iconPath = (releaseId: string, size: IconSize) => `/cs-og/${releaseId}/icon/${size}`;

/** "Jordan Ruiz" → "JR"; "María de la Cruz" → "MC"; one word → its first letter. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : '';
  return (first + last).toUpperCase();
}

const LOGO_TYPES = /^image\/(png|jpeg|svg\+xml)\b/;
const LOGO_MAX_BYTES = 1_000_000;

/**
 * The logo as a data URL the image renderer can draw, or null (none, unreadable,
 * too big). An uploaded logo is read through this host's /cs-media route; any
 * other logo only from an https URL.
 */
export async function logoDataUrl(spec: SiteSpec, origin: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  const src = spec.chrome.header.logo?.src;
  if (!src) return null;
  const asset = assetIdOf(src);
  let url: string;
  if (asset) url = `${origin}${mediaPath('/cs-media', { id: asset, ratio: 'orig', fx: 50, fy: 50, width: 320, format: 'jpeg' })}`;
  else if (/^https:\/\//i.test(src)) url = src;
  else return null;
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(3_000) });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !LOGO_TYPES.test(type)) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > LOGO_MAX_BYTES) return null;
    return `data:${type.split(';')[0]};base64,${Buffer.from(bytes).toString('base64')}`;
  } catch {
    return null;
  }
}

export function siteIcon(spec: SiteSpec, size: IconSize, logo: string | null, headers: Record<string, string> = {}): ImageResponse {
  const theme = buildTheme(spec.theme);
  const band = theme.contexts.brand;
  const pad = Math.round(size * 0.12);
  return new ImageResponse(
    logo ? (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff', padding: pad }}>
        <img src={logo} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
      </div>
    ) : (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: band.bg,
          color: band.fg,
          fontSize: Math.round(size * 0.46),
          fontWeight: 800,
          letterSpacing: -Math.round(size * 0.01),
          // Square on Apple devices (they round the corners themselves); a soft square elsewhere.
          borderRadius: size === 180 ? 0 : Math.round(size * 0.18),
        }}
      >
        {initials(spec.site.candidateName)}
      </div>
    ),
    { width: size, height: size, headers },
  );
}
