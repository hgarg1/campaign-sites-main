import type { PNG } from 'pngjs';

/** A run this long (half-resolution pixels, so 48 CSS px) on a single row is a line, not text. */
export const HAIRLINE_RUN = 24;

/**
 * Differing pixels in a pixelmatch diff mask, leaving out isolated hairline rows: a row with no
 * difference just above or below, whose differences are mostly long runs. Two causes, neither a real
 * change: Chrome sometimes draws a seam across the full width at a tile edge, and a 1px border
 * that lands on a half device pixel in a half-resolution shot rounds to a different shade from
 * run to run. Text, icons and layout changes always span more than one row.
 */
export function countDiffs(mask: PNG, w: number, h: number): number {
  const rows = Array.from({ length: h }, (_, y) => {
    let n = 0;
    let run = 0;
    let inLongRuns = 0;
    for (let x = 0; x <= w; x++) {
      if (x < w && mask.data[(y * w + x) * 4 + 3]) {
        n++;
        run++;
      } else {
        if (run >= HAIRLINE_RUN) inLongRuns += run;
        run = 0;
      }
    }
    return { n, hairline: n >= w * 0.9 || (n > 0 && inLongRuns >= n * 0.75) };
  });
  return rows.reduce((sum, r, y) => (r.hairline && !rows[y - 1]?.n && !rows[y + 1]?.n ? sum : sum + r.n), 0);
}
