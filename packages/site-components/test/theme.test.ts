import { describe, expect, it } from 'vitest';
import { DIRECTIONS, IMAGE_TREATMENTS, PALETTE_FAMILIES, PARTIES } from '@campaignsites/site-spec';
import { buildTheme, contrast, ensureContrast, hexToOklch, oklchToHex, PARTY_LOOKS } from '../src/theme';

/** Small deterministic PRNG so the property test is repeatable. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
const randomHex = (r: () => number) =>
  '#' + [0, 0, 0].map(() => Math.floor(r() * 256).toString(16).padStart(2, '0')).join('');

describe('color math', () => {
  it('round-trips hex through OKLCH', () => {
    for (const hex of ['#1d4fd8', '#c8102e', '#f0b400', '#2e7d32', '#000000', '#ffffff']) {
      expect(oklchToHex(hexToOklch(hex))).toBe(hex);
    }
  });
  it('computes WCAG contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeGreaterThan(4.5);
  });
  it('ensureContrast keeps hue and reaches the target', () => {
    const out = ensureContrast('#f0b400', '#ffffff', 4.5);
    expect(contrast(out, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(Math.abs(hexToOklch(out).h - hexToOklch('#f0b400').h)).toBeLessThan(6);
  });
});

describe('buildTheme', () => {
  it('every party look passes every contrast check, in every direction, light and dark', () => {
    for (const party of PARTIES) {
      for (const direction of DIRECTIONS) {
        const t = buildTheme({ ...PARTY_LOOKS[party].theme, direction, allowDark: true });
        const failing = t.checks.filter((c) => c.ratio < c.min);
        expect(failing, `${party}/${direction}`).toEqual([]);
      }
    }
  });

  it('every palette in every party family passes every contrast check, in every direction and treatment (PW-233)', () => {
    for (const party of PARTIES) {
      for (const p of PALETTE_FAMILIES[party]) {
        for (const [i, direction] of DIRECTIONS.entries()) {
          const t = buildTheme({ direction, brand: p.brand, accent: p.accent, ...(p.ink ? { ink: p.ink } : {}), imageTreatment: IMAGE_TREATMENTS[i % IMAGE_TREATMENTS.length], allowDark: true });
          expect(t.checks.filter((c) => c.ratio < c.min), `${p.id}/${direction}`).toEqual([]);
        }
      }
    }
  });

  it("starts each party at its family's first palette, and names every palette once", () => {
    for (const party of PARTIES) {
      const [first] = PALETTE_FAMILIES[party];
      const look = PARTY_LOOKS[party].theme as { brand: string; accent: string; ink?: string };
      expect({ brand: look.brand.toLowerCase(), accent: look.accent.toLowerCase(), ink: look.ink?.toLowerCase() }, party).toEqual({ brand: first.brand, accent: first.accent, ink: first.ink });
      expect(PALETTE_FAMILIES[party].length, party).toBeGreaterThanOrEqual(4);
    }
    const ids = PARTIES.flatMap((party) => PALETTE_FAMILIES[party].map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('any brand and accent a campaign picks still produces an accessible theme', () => {
    const r = rng(42);
    for (let i = 0; i < 300; i++) {
      const input = { direction: DIRECTIONS[i % 4], brand: randomHex(r), accent: randomHex(r), imageTreatment: 'natural' as const, allowDark: i % 2 === 0 };
      const t = buildTheme(input);
      const failing = t.checks.filter((c) => c.ratio < c.min);
      expect(failing, JSON.stringify(input)).toEqual([]);
    }
  });

  it('scopes its CSS and sets every background context', () => {
    const t = buildTheme(PARTY_LOOKS.GREEN.theme, '.site-x');
    for (const bg of ['surface', 'alt', 'brand', 'deep', 'accent']) expect(t.css).toContain(`.site-x [data-bg="${bg}"]`);
    expect(t.css).not.toMatch(/undefined|NaN/);
  });
});
