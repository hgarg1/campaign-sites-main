/**
 * @jest-environment node
 */

jest.mock('@/lib/database', () => ({ prisma: {} }));

import sharp from 'sharp';
import { cropBox, isLabelledAiGenerated, MediaRejected, processUpload, renderDerivative, sniffImage } from '@/lib/site-media';

const photo = (width = 1200, height = 800) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } } });

describe('image pipeline (PW-114)', () => {
  it('sniffs real image types and refuses everything else', async () => {
    expect(sniffImage(await photo().jpeg().toBuffer())).toBe('image/jpeg');
    expect(sniffImage(await photo().png().toBuffer())).toBe('image/png');
    expect(sniffImage(await photo().webp().toBuffer())).toBe('image/webp');
    expect(sniffImage(await photo(64, 64).avif().toBuffer())).toBe('image/avif');
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00\x00\x00'))).toBeNull();
  });

  it('removes EXIF (GPS included) and applies the orientation before dropping it', async () => {
    const input = await photo(1200, 800)
      .withExif({ IFD0: { Make: 'TestCam', Model: 'X' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '38/1 53/1 0/1' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await processUpload(input, { kind: 'landscape', attestedNotAi: true });
    const meta = await sharp(out.data).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(out.data.includes('TestCam')).toBe(false);
    // Orientation 6 means "rotate 90°": the stored image is upright and portrait.
    expect([out.width, out.height]).toEqual([800, 1200]);
    expect(out.mimeType).toBe('image/webp');
  });

  it('scales large images down and never up', async () => {
    const big = await processUpload(await photo(4000, 2000).jpeg().toBuffer(), { kind: 'landscape', attestedNotAi: true });
    expect([big.width, big.height]).toEqual([3200, 1600]);
    const small = await processUpload(await photo(300, 200).jpeg().toBuffer(), { kind: 'landscape', attestedNotAi: true });
    expect([small.width, small.height]).toEqual([300, 200]);
  });

  it('refuses AI-labelled photos, and photos without the attestation; logos are exempt', async () => {
    const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta>';
    const ai = await photo().withXmp(xmp).jpeg().toBuffer();
    expect(isLabelledAiGenerated(ai)).toBe(true);
    await expect(processUpload(ai, { kind: 'portrait', attestedNotAi: true })).rejects.toThrow(/AI-generated/);
    await expect(processUpload(await photo().jpeg().toBuffer(), { kind: 'portrait', attestedNotAi: false })).rejects.toThrow(MediaRejected);
    await expect(processUpload(ai, { kind: 'logo', attestedNotAi: false })).resolves.toMatchObject({ mimeType: 'image/webp' });
  });

  it('refuses oversized, unknown and damaged files', async () => {
    await expect(processUpload(Buffer.alloc(5 * 1024 * 1024), { kind: 'logo', attestedNotAi: false })).rejects.toThrow(/4 MB/);
    await expect(processUpload(Buffer.from('%PDF-1.7 not an image at all'), { kind: 'logo', attestedNotAi: false })).rejects.toThrow(/JPEG, PNG/);
    const truncated = (await photo().jpeg().toBuffer()).subarray(0, 400);
    await expect(processUpload(truncated, { kind: 'logo', attestedNotAi: false })).rejects.toThrow(MediaRejected);
  });

  it('crops around the focal point and stays inside the image', () => {
    expect(cropBox(1200, 800, 1, 50, 50)).toEqual({ left: 200, top: 0, width: 800, height: 800 });
    expect(cropBox(1200, 800, 1, 0, 50)).toEqual({ left: 0, top: 0, width: 800, height: 800 });
    expect(cropBox(1200, 800, 1, 100, 50)).toEqual({ left: 400, top: 0, width: 800, height: 800 });
    expect(cropBox(1200, 800, 16 / 9, 50, 10)).toEqual({ left: 0, top: 0, width: 1200, height: 675 });
    expect(cropBox(1200, 800, null, 10, 10)).toEqual({ left: 0, top: 0, width: 1200, height: 800 });
  });

  it('renders derivatives at the requested ratio, width and format', async () => {
    const stored = await processUpload(await photo(2400, 1600).jpeg().toBuffer(), { kind: 'landscape', attestedNotAi: true });
    const asset = { data: stored.data, width: stored.width, height: stored.height, hasAlpha: false };
    for (const [format, mime] of [['avif', 'heif'], ['webp', 'webp'], ['jpeg', 'jpeg']] as const) {
      const d = await renderDerivative(asset, { id: 'x'.repeat(25), ratio: '4x5', fx: 50, fy: 40, width: 640, format });
      const m = await sharp(d.body).metadata();
      expect(m.format).toBe(mime);
      expect([m.width, m.height]).toEqual([640, 800]);
    }
    const noUpscale = await renderDerivative(asset, { id: 'x'.repeat(25), ratio: 'orig', fx: 50, fy: 50, width: 2048, format: 'webp' });
    expect((await sharp(noUpscale.body).metadata()).width).toBe(2048);
  });
});

describe('malware scan of site images (ADD-2)', () => {
  const scanner = (result: { infected: boolean; signature?: string } | Error) => ({
    name: 'fake',
    scan: jest.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  });

  it('scans the original bytes before decoding, and refuses what it flags', async () => {
    const input = await photo().jpeg().toBuffer();
    const flagged = scanner({ infected: true, signature: 'EICAR' });
    await expect(processUpload(input, { kind: 'landscape', attestedNotAi: true, scanner: flagged })).rejects.toThrow(/flagged by our malware scan/);
    expect(flagged.scan).toHaveBeenCalledWith(input, 'site-image');
  });

  it('refuses when a configured scanner cannot run, and accepts a clean scan', async () => {
    const input = await photo().jpeg().toBuffer();
    await expect(processUpload(input, { kind: 'landscape', attestedNotAi: true, scanner: scanner(new Error('timeout')) })).rejects.toThrow(/could not check/);
    await expect(processUpload(input, { kind: 'landscape', attestedNotAi: true, scanner: scanner({ infected: false }) })).resolves.toMatchObject({ mimeType: 'image/webp' });
  });
});
