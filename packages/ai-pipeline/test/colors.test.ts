import { describe, expect, it } from 'vitest';
import { dominantColors, statedColors } from '../src';

describe('statedColors (PW-234)', () => {
  it('reads the colors a brief names as the campaign’s, in order', () => {
    expect(statedColors('Our campaign colors are navy blue and gold.')).toMatchObject({ brand: '#1b2a4a', accent: '#e0a800' });
    expect(statedColors('Palette: forest green, with a touch of orange.')).toMatchObject({ brand: '#1f5c2e', accent: '#d9631e' });
    expect(statedColors('Brand colors: #7A1F2B and #E0A800')).toMatchObject({ brand: '#7a1f2b', accent: '#e0a800' });
  });

  it('takes one color alone, leaving the accent to the party palette', () => {
    const one = statedColors('Our color is teal.');
    expect(one).toMatchObject({ brand: '#0f6e69' });
    expect(one?.accent).toBeUndefined();
  });

  it('never reads color words the brief does not give as the campaign’s colors', () => {
    expect(statedColors('Pat will bring green energy jobs to a red county and protect blue lakes.')).toBeNull();
    expect(statedColors('Our colors are cream and white.')).toBeNull();
    expect(statedColors(null, undefined, '')).toBeNull();
  });

  it('reads the description when the brief names none', () => {
    expect(statedColors('A brief with no colors.', 'Use our colors: maroon and gold.')).toMatchObject({ brand: '#7a1f2b', accent: '#e0a800' });
  });
});

/** RGBA pixels: `n` of each color. */
function pixels(...runs: Array<[number, number, number, number, number]>): Uint8Array {
  const out: number[] = [];
  for (const [n, r, g, b, a] of runs) for (let i = 0; i < n; i++) out.push(r, g, b, a);
  return new Uint8Array(out);
}

describe('dominantColors (PW-234)', () => {
  it('finds a logo’s two strongest hues, as the logo uses them', () => {
    const logo = pixels([500, 255, 255, 255, 0], [300, 27, 58, 122, 255], [120, 200, 16, 46, 255], [80, 255, 255, 255, 255]);
    expect(dominantColors(logo)).toEqual({ brand: '#1b3a7a', accent: '#c8102e', words: 'logo' });
  });

  it('gives one color when the logo has one hue', () => {
    expect(dominantColors(pixels([300, 46, 125, 50, 255], [200, 20, 20, 20, 255]))).toEqual({ brand: '#2e7d32', words: 'logo' });
  });

  it('finds nothing in a black, white or grey logo, or a transparent one', () => {
    expect(dominantColors(pixels([300, 20, 20, 20, 255], [300, 128, 128, 128, 255], [300, 255, 255, 255, 255]))).toBeNull();
    expect(dominantColors(pixels([100, 200, 16, 46, 0]))).toBeNull();
  });

  it('ignores a stray edge of color', () => {
    expect(dominantColors(pixels([1000, 20, 20, 20, 255], [10, 200, 16, 46, 255]))).toBeNull();
  });
});
