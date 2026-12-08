/**
 * PW-234: the colors a campaign's logo carries, for a site whose brief names
 * none. The pixels are read here (sharp); which colors count is decided in
 * the pipeline (dominantColors).
 */
import sharp from 'sharp';
import { dominantColors, type StatedColors } from '@campaignsites/ai-pipeline';
import { MAX_INPUT_PIXELS } from './site-media';

export async function logoColors(data: Buffer | Uint8Array): Promise<StatedColors | null> {
  try {
    const { data: px } = await sharp(Buffer.from(data), { limitInputPixels: MAX_INPUT_PIXELS })
      .resize(64, 64, { fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return dominantColors(new Uint8Array(px.buffer, px.byteOffset, px.length));
  } catch {
    return null;
  }
}
