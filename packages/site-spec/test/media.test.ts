import { describe, expect, it } from 'vitest';
import { assetIdOf, assetRefs, mediaPath, parseMediaPath, ratioToken } from '../src';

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

describe('assetRefs (ADD-2)', () => {
  it('finds every asset reference with its path, and flags malformed ones', () => {
    const spec = {
      chrome: { header: { logo: { src: 'asset:ckabcdefghijklmnopqrstuv' } } },
      pages: [{ sections: [{ content: { media: { src: 'asset:not-an-id' }, other: 'https://x.test/a.jpg', items: [{ photo: { src: 'asset:ckzyxwvutsrqponmlkjihgfe' } }] } }] }],
    };
    expect(assetRefs(spec)).toEqual([
      { id: 'ckabcdefghijklmnopqrstuv', path: 'chrome.header.logo.src' },
      { id: null, path: 'pages[0].sections[0].content.media.src' },
      { id: 'ckzyxwvutsrqponmlkjihgfe', path: 'pages[0].sections[0].content.items[0].photo.src' },
    ]);
    expect(assetRefs({ a: 'placeholder:portrait', b: 3, c: null })).toEqual([]);
  });
});

describe('specComponents (ADD-4)', () => {
  it('lists each section variant, layout format and card kind a spec uses, once', async () => {
    const { specComponents } = await import('../src');
    const spec = {
      pages: [
        { sections: [{ type: 'hero', variant: 'statement', content: {} }, { type: 'layout', variant: 'bento', content: { cards: [{ kind: 'stat' }, { kind: 'cta' }, { kind: 'stat' }] } }] },
        { sections: [{ type: 'hero', variant: 'statement', content: {} }, { type: 'donate', variant: 'band', content: {} }] },
      ],
    };
    expect(specComponents(spec)).toEqual(['card.cta', 'card.stat', 'donate.band', 'hero.statement', 'layout.bento']);
    expect(specComponents(null)).toEqual([]);
    expect(specComponents({ pages: [{ sections: [{ type: 3 }] }] })).toEqual([]);
  });
});
