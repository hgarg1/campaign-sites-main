import sharp from 'sharp';
import { MAX_INPUT_PIXELS, MediaRejected, sniffImage } from '@/lib/site-media';

/**
 * PW-242: background removal, for cut-out portraits (the split-portrait and
 * editorial heroes set a cut-out over a shape of the brand color).
 *
 * The work is done by a service the operator chooses; nothing here is tied to
 * one. Two kinds are understood:
 *
 *   removebg  remove.bg's API, or any service that speaks it: a multipart
 *             `image_file`, the key in `X-Api-Key`, a PNG back.
 *   http      a plain endpoint: the image as the request body, the key as a
 *             bearer token, an image with transparency back.
 *
 * Configuration (all server-side):
 *   MEDIA_CUTOUT_ENABLED=true
 *   MEDIA_CUTOUT_PROVIDER=removebg | http
 *   MEDIA_CUTOUT_API_KEY=…
 *   MEDIA_CUTOUT_URL=…          required for http; overrides removebg's URL
 *
 * The campaign's photo is sent to that service, so turn this on only with a
 * provider the operator has a data agreement with.
 */
export interface CutoutProvider {
  name: string;
  /** The photo without its background: an image with an alpha channel. */
  removeBackground(image: Buffer): Promise<Buffer>;
}

/** Each cut-out is a paid call to the provider: a site keeps at most this many. */
export const MAX_CUTOUTS_PER_SITE = 20;

const REMOVE_BG_URL = 'https://api.remove.bg/v1.0/removebg';
const TIMEOUT_MS = 30_000;

export class CutoutUnavailable extends Error {}

export function cutoutProvider(env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): CutoutProvider | null {
  if (env.MEDIA_CUTOUT_ENABLED !== 'true') return null;
  const key = env.MEDIA_CUTOUT_API_KEY;
  const kind = env.MEDIA_CUTOUT_PROVIDER;
  if (!key) return null;
  if (kind === 'removebg') {
    const url = env.MEDIA_CUTOUT_URL || REMOVE_BG_URL;
    return {
      name: 'removebg',
      async removeBackground(image) {
        const form = new FormData();
        form.set('image_file', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'photo.jpg');
        form.set('size', 'auto');
        form.set('format', 'png');
        return send(fetcher, url, { method: 'POST', headers: { 'X-Api-Key': key, accept: 'image/png' }, body: form });
      },
    };
  }
  if (kind === 'http' && env.MEDIA_CUTOUT_URL) {
    const url = env.MEDIA_CUTOUT_URL;
    return {
      name: 'http',
      async removeBackground(image) {
        return send(fetcher, url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'image/jpeg', accept: 'image/png, image/webp' }, body: new Uint8Array(image) });
      },
    };
  }
  return null;
}

async function send(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new CutoutUnavailable('The background removal service did not answer. Try again in a minute.');
  }
  // The service's own error text is not shown: it may carry account details.
  if (res.status === 402 || res.status === 429) throw new CutoutUnavailable('The background removal service is out of credits or busy. Try again later.');
  if (!res.ok) throw new CutoutUnavailable('The background removal service could not process this photo.');
  return Buffer.from(await res.arrayBuffer());
}

/** What the service is sent: the stored photo as a JPEG (every service reads it), at most 2400px. */
export async function cutoutInput(stored: Buffer | Uint8Array): Promise<Buffer> {
  return sharp(Buffer.from(stored), { limitInputPixels: MAX_INPUT_PIXELS })
    .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 92 })
    .toBuffer();
}

/**
 * The service's answer, checked and stored as our own image: a real image,
 * with transparency, a subject neither missing nor the whole frame, trimmed to
 * the subject, re-encoded as WebP.
 */
export async function processCutout(answer: Buffer): Promise<{ data: Buffer; width: number; height: number; sizeBytes: number }> {
  if (!sniffImage(answer)) throw new MediaRejected('The background removal service sent back something that is not an image.');
  const image = sharp(answer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
  const meta = await image.metadata();
  if (!meta.hasAlpha) throw new MediaRejected('The background removal service sent back a photo with its background.');
  const alpha = await sharp(answer).extractChannel('alpha').stats();
  const covered = alpha.channels[0].mean / 255;
  if (covered < 0.03) throw new MediaRejected('No person was found in this photo to cut out.');
  if (covered > 0.97) throw new MediaRejected('The background could not be told apart from the person in this photo.');
  const { data, info } = await sharp(answer)
    .trim({ threshold: 1 })
    .resize({ width: 3200, height: 3200, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 92, alphaQuality: 100, effort: 4 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, sizeBytes: data.length };
}
