import { describe, expect, it } from 'vitest';
import { assetIdOf, mediaPath, parseMediaPath, ratioToken } from '../src';

const id = 'classet00000000000000001';

describe('media addressing (PW-114)', () => {
  it('round-trips a derivative path', () => {
    const p = mediaPath('/cs-media', { id, ratio: '4x5', fx: 50, fy: 40, width: 640, format: 'avif' });
    expect(p).toBe(`/cs-media/${id}/4x5/50-40/640.avif`);
    expect(parseMediaPath(p.split('/').slice(2))).toEqual({ id, ratio: '4x5', fx: 50, fy: 40, width: 640, format: 'avif' });
  });

  it('refuses anything outside the closed set', () => {
    const ok = [id, '4x5', '50-40', '640.avif'];
    expect(parseMediaPath(ok)).not.toBeNull();
    expect(parseMediaPath([id, '7x3', '50-40', '640.avif'])).toBeNull();
    expect(parseMediaPath([id, '4x5', '101-40', '640.avif'])).toBeNull();
    expect(parseMediaPath([id, '4x5', '50-40', '641.avif'])).toBeNull();
    expect(parseMediaPath([id, '4x5', '50-40', '640.gif'])).toBeNull();
    expect(parseMediaPath(['../etc', '4x5', '50-40', '640.avif'])).toBeNull();
    expect(parseMediaPath(ok.slice(0, 3))).toBeNull();
  });

  it('maps CSS ratios and asset keys', () => {
    expect(ratioToken('16/9')).toBe('16x9');
    expect(ratioToken('21/9')).toBe('orig');
    expect(ratioToken(undefined)).toBe('orig');
    expect(assetIdOf(`asset:${id}`)).toBe(id);
    expect(assetIdOf('asset:../x')).toBeNull();
    expect(assetIdOf('ph:rally')).toBeNull();
  });
});
