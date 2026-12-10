/**
 * PW-114: how an uploaded image is addressed. The spec stores `asset:<id>`;
 * pages request derived files at
 *   <base>/<id>/<ratio>/<fx>-<fy>/<width>.<format>
 * where ratio is one the variants use (or `orig`), fx/fy is the focal point
 * in whole percent, and width is one of MEDIA_WIDTHS. The set is closed so the
 * cache holds a bounded number of files per image.
 */

export const ASSET_PREFIX = 'asset:';
export const MEDIA_RATIOS = ['1x1', '16x9', '16x10', '4x3', '3x2', '4x5', 'orig'] as const;
export type MediaRatio = (typeof MEDIA_RATIOS)[number];
export const MEDIA_WIDTHS = [320, 480, 640, 960, 1280, 1600, 2048] as const;
export const MEDIA_FORMATS = ['avif', 'webp', 'jpeg'] as const;
export type MediaFormat = (typeof MEDIA_FORMATS)[number];

const ASSET_ID = /^[a-z0-9]{20,32}$/;

export function assetIdOf(src: string): string | null {
  if (!src.startsWith(ASSET_PREFIX)) return null;
  const id = src.slice(ASSET_PREFIX.length);
  return ASSET_ID.test(id) ? id : null;
}

/**
 * ADD-2: every `asset:` reference in a spec (or any JSON value), with where it
 * is. `id` is null for a reference that is not a well-formed asset id.
 */
export function assetRefs(value: unknown, path = ''): { id: string | null; path: string }[] {
  if (typeof value === 'string') return value.startsWith(ASSET_PREFIX) ? [{ id: assetIdOf(value), path }] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => assetRefs(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => assetRefs(v, path ? `${path}.${k}` : k));
  }
  return [];
}

/** "16/9" (CSS) → "16x9"; anything not in the set → "orig". */
export function ratioToken(cssRatio?: string): MediaRatio {
  const t = (cssRatio ?? '').replace(/\s/g, '').replace('/', 'x');
  return (MEDIA_RATIOS as readonly string[]).includes(t) ? (t as MediaRatio) : 'orig';
}

export function ratioValue(r: MediaRatio): number | null {
  if (r === 'orig') return null;
  const [w, h] = r.split('x').map(Number);
  return w / h;
}

export interface MediaRequest {
  id: string;
  ratio: MediaRatio;
  /** Focal point in whole percent. */
  fx: number;
  fy: number;
  width: (typeof MEDIA_WIDTHS)[number];
  format: MediaFormat;
}

export function mediaPath(base: string, r: Omit<MediaRequest, 'width' | 'format'> & { width: number; format: MediaFormat }): string {
  return `${base}/${r.id}/${r.ratio}/${r.fx}-${r.fy}/${r.width}.${r.format}`;
}

/** Parse the path segments after the base; null for anything outside the closed set. */
export function parseMediaPath(segments: string[]): MediaRequest | null {
  if (segments.length !== 4) return null;
  const [id, ratio, focal, file] = segments;
  const f = /^(\d{1,3})-(\d{1,3})$/.exec(focal);
  const w = /^(\d+)\.(avif|webp|jpeg)$/.exec(file);
  if (!ASSET_ID.test(id) || !(MEDIA_RATIOS as readonly string[]).includes(ratio) || !f || !w) return null;
  const fx = Number(f[1]);
  const fy = Number(f[2]);
  const width = Number(w[1]);
  if (fx > 100 || fy > 100 || !(MEDIA_WIDTHS as readonly number[]).includes(width)) return null;
  return { id, ratio: ratio as MediaRatio, fx, fy, width: width as MediaRequest['width'], format: w[2] as MediaFormat };
}
