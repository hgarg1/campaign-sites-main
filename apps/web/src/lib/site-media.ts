import { createHash } from 'node:crypto';
import sharp, { type Metadata, type OutputInfo, type Sharp } from 'sharp';
import { MEDIA_KINDS, parseMediaPath, ratioValue, type MediaRequest } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { malwareScanner, scanBytes, type MalwareScanner } from '@/lib/malware-scan';

/**
 * PW-114: the image pipeline.
 *
 * Upload: the bytes are sniffed (the declared type is ignored), size- and
 * pixel-limited, refused if labelled AI-generated (unless it is a logo),
 * rotated upright, scaled to at most 3200px and re-encoded. Re-encoding drops
 * every metadata block, including EXIF GPS location.
 *
 * Delivery: a derivative is cut from the stored image at a fixed ratio around
 * the focal point, scaled to one of a closed set of widths, and encoded as
 * AVIF, WebP or JPEG. Stored images never change, so derivatives are cached
 * for a year.
 */

/** Vercel caps request bodies at 4.5 MB; leave room for the multipart envelope. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_INPUT_PIXELS = 40_000_000;
const MAX_EDGE = 3200;

export type MediaKind = (typeof MEDIA_KINDS)[number];
export type SniffedType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';

/** Background removal for cut-outs: see lib/cutout.ts (PW-242). */

const ascii = (buf: Buffer, start: number, end: number) => buf.subarray(start, end).toString('latin1');

/** The real type from the file's first bytes, or null for anything else (SVG, GIF, HEIC, PDF…). */
export function sniffImage(buf: Buffer): SniffedType | null {
  if (buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(buf, 4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(buf, 8, 12))) return 'image/avif';
  return null;
}

/**
 * IPTC's digital source type for generative AI ("trainedAlgorithmicMedia", and
 * "compositeWithTrainedAlgorithmicMedia") appears in XMP and in C2PA manifests
 * written by the major generators. Absence proves nothing, so uploads of
 * people also need the uploader's attestation.
 */
export function isLabelledAiGenerated(buf: Buffer): boolean {
  return buf.includes('trainedAlgorithmicMedia', 0, 'latin1');
}

export type ProcessedUpload = {
  data: Buffer;
  mimeType: 'image/webp';
  width: number;
  height: number;
  hasAlpha: boolean;
  sizeBytes: number;
  sha256: string;
};

export class MediaRejected extends Error {}

export async function processUpload(
  input: Buffer,
  opts: { kind: MediaKind; attestedNotAi: boolean; scanner?: MalwareScanner | null },
): Promise<ProcessedUpload> {
  if (input.length > MAX_UPLOAD_BYTES) throw new MediaRejected('Images can be up to 4 MB.');
  if (!sniffImage(input)) throw new MediaRejected('Upload a JPEG, PNG, WebP or AVIF image.');
  // ADD-2: the original bytes pass the malware scan (PW-307) before the decoder sees them.
  // What is stored is re-encoded pixels, so nothing hidden in the file survives either way.
  const scan = await scanBytes(input, 'site-image', opts.scanner === undefined ? malwareScanner() : opts.scanner);
  if (scan.status === 'infected') {
    logger.warn('Site image refused: malware scan matched', 'uploads', { engine: scan.engine, signature: scan.signature, sizeBytes: input.length });
    throw new MediaRejected('This image was flagged by our malware scan and cannot be used.');
  }
  if (scan.status === 'failed') {
    logger.error('Site image refused: malware scan unavailable', 'uploads', { engine: scan.engine, error: scan.error });
    throw new MediaRejected('We could not check this image just now. Try again in a few minutes.');
  }
  if (opts.kind !== 'logo') {
    if (isLabelledAiGenerated(input)) throw new MediaRejected('This image is labelled as AI-generated. Only real photos can be used.');
    if (!opts.attestedNotAi) throw new MediaRejected('Confirm the photo is real and not AI-generated.');
  }

  let image: Sharp;
  let meta: Metadata;
  try {
    image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
    meta = await image.metadata();
  } catch {
    throw new MediaRejected('This image could not be read. It may be damaged or too large.');
  }
  if (!meta.width || !meta.height) throw new MediaRejected('This image could not be read.');

  const hasAlpha = !!meta.hasAlpha;
  let encoded: { data: Buffer; info: OutputInfo };
  try {
    encoded = await image
      .rotate() // apply the EXIF orientation before the metadata is dropped
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 92, alphaQuality: 100, effort: 4 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    // Truncated or corrupt data often only fails once pixels are decoded.
    throw new MediaRejected('This image could not be read. It may be damaged.');
  }
  const { data, info } = encoded;

  return {
    data,
    mimeType: 'image/webp',
    width: info.width,
    height: info.height,
    hasAlpha,
    sizeBytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
}

/** The crop box for a ratio around a focal point (fx, fy in 0–100), clamped inside the image. */
export function cropBox(width: number, height: number, ratio: number | null, fx: number, fy: number) {
  if (ratio === null) return { left: 0, top: 0, width, height };
  let w = width;
  let h = Math.round(width / ratio);
  if (h > height) {
    h = height;
    w = Math.round(height * ratio);
  }
  const clamp = (v: number, max: number) => Math.min(Math.max(0, v), max);
  const left = clamp(Math.round((fx / 100) * width - w / 2), width - w);
  const top = clamp(Math.round((fy / 100) * height - h / 2), height - h);
  return { left, top, width: w, height: h };
}

export const MEDIA_CONTENT_TYPES = { avif: 'image/avif', webp: 'image/webp', jpeg: 'image/jpeg' } as const;

export async function renderDerivative(
  asset: { data: Buffer | Uint8Array; width: number; height: number; hasAlpha: boolean },
  req: MediaRequest,
): Promise<{ body: Buffer; contentType: string }> {
  const box = cropBox(asset.width, asset.height, ratioValue(req.ratio), req.fx, req.fy);
  let img = sharp(Buffer.from(asset.data), { limitInputPixels: MAX_INPUT_PIXELS })
    .extract(box)
    .resize({ width: Math.min(req.width, box.width), withoutEnlargement: true });
  if (req.format === 'avif') img = img.avif({ quality: 55, effort: 3 });
  else if (req.format === 'webp') img = img.webp({ quality: 76, alphaQuality: 90 });
  else img = (asset.hasAlpha ? img.flatten({ background: '#ffffff' }) : img).jpeg({ quality: 80, mozjpeg: true });
  return { body: await img.toBuffer(), contentType: MEDIA_CONTENT_TYPES[req.format] };
}

/** The fields an asset listing returns (never the bytes). */
export const ASSET_SELECT = { id: true, kind: true, alt: true, width: true, height: true, hasAlpha: true, sizeBytes: true, createdAt: true } as const;

export const DERIVATIVE_CACHE = 'public, max-age=31536000, s-maxage=31536000, immutable';

/**
 * A derivative as an HTTP response, for one asset of one website. ADD-2: the
 * website is always named, so a site can only ever serve its own images.
 * `public` is the renderer's year-long cache; the editor's copy stays private.
 */
export async function derivativeResponse(
  segments: string[],
  websiteId: string,
  cache: 'public' | 'private' = 'private',
  /** ADD-7: whether a held upload may be shown here. Without it, held uploads are not. */
  showsHeld?: (assetId: string) => Promise<boolean>,
): Promise<Response> {
  const req = parseMediaPath(segments);
  if (!req) return new Response('Not found', { status: 404 });
  const asset = await prisma.siteAsset.findFirst({
    where: { id: req.id, websiteId },
    select: { id: true, held: true, data: true, width: true, height: true, hasAlpha: true },
  });
  if (!asset) return new Response('Not found', { status: 404 });
  if (asset.held && !(showsHeld && (await showsHeld(asset.id)))) return new Response('Not found', { status: 404 });
  const { body, contentType } = await renderDerivative(asset, req);
  return new Response(new Uint8Array(body), {
    headers: {
      'content-type': contentType,
      'cache-control': cache === 'public' ? DERIVATIVE_CACHE : 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
    },
  });
}
