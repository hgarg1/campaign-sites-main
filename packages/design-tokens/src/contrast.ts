/**
 * WCAG 2.1 contrast, and the rule that keeps a campaign's colour readable.
 *
 * A campaign may pick any colour, and the portal and the app paint text on it
 * (buttons) and with it (links, selected tabs). So the text colour on an accent
 * is chosen by measured contrast, and an accent that cannot reach 4.5:1 against
 * the surface it sits on is replaced by the nearest darker (light mode) or
 * lighter (dark mode) step of itself: still recognisably the campaign's colour,
 * always readable.
 */

export type Rgb = [number, number, number];

/** WCAG AA for normal text. */
export const AA_TEXT = 4.5;
/** WCAG AA for large text and for UI components. */
export const AA_LARGE = 3;

export const WHITE = '#ffffff';
/** Near-black used for text on light accents (Tailwind gray-900). */
export const INK = '#111827';

/** Parse `#rgb` or `#rrggbb` (the # optional). Null for anything else. */
export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return null;
  const h = m[1];
  const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

export function toHex([r, g, b]: Rgb): string {
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

/** Relative luminance per WCAG 2.1, 0 (black) to 1 (white). */
export function relativeLuminance(color: string | Rgb): number {
  const rgb = typeof color === 'string' ? parseHex(color) : color;
  if (!rgb) return NaN;
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** Contrast ratio per WCAG 2.1, 1 to 21. NaN when either colour cannot be parsed. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The text colour for a label on `background`: whichever of the candidates
 * contrasts most (white or near-black by default). White for a colour that
 * cannot be parsed, since tenant branding can hold anything.
 */
export function readableForeground(background: string, candidates: readonly string[] = [WHITE, INK]): string {
  if (!parseHex(background)) return candidates[0] ?? WHITE;
  let best = candidates[0] ?? WHITE;
  for (const candidate of candidates) {
    if (contrastRatio(background, candidate) > contrastRatio(background, best)) best = candidate;
  }
  return best;
}

/** Scale each channel toward black (`amount` < 1) or white (> 1, up to 2). Unparseable input comes back unchanged. */
export function shade(hex: string, amount: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const adjust = (c: number) => (amount <= 1 ? c * amount : c + (255 - c) * (amount - 1));
  return toHex([adjust(rgb[0]), adjust(rgb[1]), adjust(rgb[2])]);
}

/**
 * `color` if it reaches `min` against `against`; otherwise the nearest step of
 * it, darker on a light surface and lighter on a dark one, that does. Black or
 * white as a last resort. Unparseable input comes back unchanged.
 */
export function ensureContrast(color: string, against: string, min: number = AA_TEXT): string {
  const rgb = parseHex(color);
  if (!rgb || !parseHex(against)) return color;
  const hex = toHex(rgb);
  if (contrastRatio(hex, against) >= min) return hex;
  // Move away from the surface: darker on a lighter surface, lighter on a darker
  // one; the other way if that cannot get there (black on a dark surface).
  const away = relativeLuminance(against) >= relativeLuminance(hex);
  const darken = contrastRatio(away ? '#000000' : WHITE, against) >= min ? away : !away;
  for (let step = 1; step <= 50; step += 1) {
    const candidate = shade(hex, darken ? 1 - step / 50 : 1 + step / 50);
    if (contrastRatio(candidate, against) >= min) return candidate;
  }
  return darken ? '#000000' : WHITE;
}

export type ColorMode = 'light' | 'dark';

export type Accent = {
  /** The colour for buttons, links, the selected tab: readable on the surface. */
  accent: string;
  /** The text colour on a filled accent (a primary button's label). */
  onAccent: string;
  /** True when the campaign's own colour was replaced by a step of it. */
  adjusted: boolean;
};

/**
 * A campaign's colour made safe to use as the accent on `surface`: as text on
 * it (links, tabs) and under text (buttons), both at 4.5:1 or better.
 */
export function campaignAccent(color: string, surface: string): Accent {
  const original = parseHex(color) ? toHex(parseHex(color)!) : null;
  if (!original) return { accent: color, onAccent: WHITE, adjusted: false };
  const accent = ensureContrast(original, surface);
  // The label on a filled button: white, near-black, or the surface itself (dark mode).
  const onAccent = readableForeground(accent, [WHITE, INK, surface]);
  return { accent, onAccent, adjusted: accent !== original };
}
