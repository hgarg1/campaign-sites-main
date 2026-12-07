import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { countDiffs } from '../scripts/pixel-diff';

/** A diff mask w×h with the given pixels set. */
function mask(w: number, h: number, on: Array<[number, number]>): PNG {
  const png = new PNG({ width: w, height: h });
  for (const [x, y] of on) png.data[(y * w + x) * 4 + 3] = 255;
  return png;
}
const row = (y: number, from: number, to: number) => Array.from({ length: to - from }, (_, i) => [from + i, y] as [number, number]);

describe('countDiffs: hairline rows are not differences', () => {
  it('skips an isolated full-width seam', () => {
    expect(countDiffs(mask(100, 10, row(4, 0, 100)), 100, 10)).toBe(0);
  });

  it('skips an isolated inset border row (CI, communityEndorsers.roll at 390): long runs, a few short bits at the ends', () => {
    expect(countDiffs(mask(193, 20, [...row(9, 0, 10), ...row(9, 40, 152), ...row(9, 183, 193)]), 193, 20)).toBe(0);
  });

  it('the real CI diff mask counts as nothing', () => {
    const png = PNG.sync.read(readFileSync(join(__dirname, 'fixtures-hairline-diff.png')));
    expect(countDiffs(png, png.width, png.height)).toBe(0);
  });

  it('counts text-like changes: short runs, or more than one row', () => {
    const glyphs = [3, 9, 15, 21, 27].flatMap((x) => row(5, x, x + 4));
    expect(countDiffs(mask(100, 10, glyphs), 100, 10)).toBe(20);
    expect(countDiffs(mask(100, 10, [...row(4, 10, 60), ...row(5, 10, 60)]), 100, 10)).toBe(100);
  });
});
