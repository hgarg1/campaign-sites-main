/**
 * PW-234: a campaign's own colors, when it has any. Read by code, never by a
 * model: a brief that says "our colors are navy and gold" gives the brand and
 * the accent, and a logo's two strongest hues give them when the brief says
 * nothing. A color the campaign states always beats a palette picked for it.
 */

export interface StatedColors {
  brand: string;
  /** Absent when only one color is stated: the party palette's accent goes with it. */
  accent?: string;
  /** The words or source the colors came from, for the build log. */
  words: string;
}

/**
 * Color words as a site can use them: each a version dark or strong enough to
 * carry white text, so "yellow" is a gold and "blue" a royal blue. White,
 * cream and greys are not brand colors and are not listed.
 */
const NAMED: Array<[RegExp, string]> = [
  [/\bnavy(?: blue)?\b/, '#1b2a4a'],
  [/\broyal blue\b/, '#2546b8'],
  [/\b(?:sky|light) blue\b/, '#2f78bd'],
  [/\b(?:teal|turquoise)\b/, '#0f6e69'],
  [/\b(?:forest|dark|hunter) green\b/, '#1f5c2e'],
  [/\bemerald\b/, '#0f7a52'],
  [/\b(?:kelly|bright) green\b/, '#2e7d32'],
  [/\bsage\b/, '#5b7a5e'],
  [/\bolive\b/, '#5f6b2a'],
  [/\bcrimson\b/, '#a51c30'],
  [/\b(?:maroon|burgundy|wine|oxblood)\b/, '#7a1f2b'],
  [/\b(?:scarlet|cardinal)\b/, '#c8102e'],
  [/\bcoral\b/, '#e0604a'],
  [/\b(?:terracotta|rust|brick)\b/, '#b5532a'],
  [/\bburnt orange\b/, '#c2541b'],
  [/\bmustard\b/, '#c9a227'],
  [/\b(?:gold|golden|amber)\b/, '#e0a800'],
  [/\b(?:purple|plum)\b/, '#5b3fb0'],
  [/\b(?:violet|lavender)\b/, '#6d4ac2'],
  [/\b(?:magenta|fuchsia)\b/, '#b0287a'],
  [/\bpink\b/, '#d6457a'],
  [/\b(?:brown|chocolate|bronze)\b/, '#7a4a28'],
  [/\b(?:charcoal|slate)\b/, '#2b2f36'],
  [/\bblack\b/, '#1a1a1a'],
  // The plain words last, so "navy blue" or "forest green" is read as one color.
  [/\bblue\b/, '#1d4fd8'],
  [/\bgreen\b/, '#2e7d32'],
  [/\bred\b/, '#c8102e'],
  [/\borange\b/, '#d9631e'],
  [/\byellow\b/, '#f2b705'],
];

const HEX = /#[0-9a-f]{6}\b/gi;

/**
 * Where a brief names its colors: "colors", "palette" or "brand colors", then
 * what follows in the same sentence. Only that part is read, so a brief about
 * "green energy" or "a red county" never colors the site.
 */
const STATEMENT = /\b(?:colou?rs?|colou?r scheme|palette)\b(?:\s+(?:are|is|were|will be|of|include|including|:|—|–|-))*\s*([^.\n;!?]{2,120})/gi;

/** The colors one stretch of text names, in the order it names them. */
function colorsIn(fragment: string): string[] {
  const found: Array<{ at: number; hex: string }> = [];
  for (const m of fragment.matchAll(HEX)) found.push({ at: m.index ?? 0, hex: m[0].toLowerCase() });
  let rest = fragment.toLowerCase();
  for (const [re, hex] of NAMED) {
    const m = re.exec(rest);
    if (!m) continue;
    found.push({ at: m.index, hex });
    // Blank the match so "blue" is not found again inside "navy blue".
    rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
  }
  const ordered = found.sort((a, b) => a.at - b.at).map((f) => f.hex);
  return ordered.filter((h, i) => ordered.indexOf(h) === i);
}

/** The colors a brief or description states as the campaign's own, or null. */
export function statedColors(...texts: Array<string | null | undefined>): StatedColors | null {
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(STATEMENT)) {
      const colors = colorsIn(m[1]);
      if (colors.length) {
        const words = m[0].trim().slice(0, 120);
        return { brand: colors[0], ...(colors[1] ? { accent: colors[1] } : {}), words };
      }
    }
  }
  return null;
}

/** sRGB (0–255) to hue (0–360), chroma and lightness (0–1). */
function hcl(r: number, g: number, b: number): { h: number; c: number; l: number } {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const c = max - min;
  let h = 0;
  if (c > 0) {
    if (max === R) h = 60 * (((G - B) / c + 6) % 6);
    else if (max === G) h = 60 * ((B - R) / c + 2);
    else h = 60 * ((R - G) / c + 4);
  }
  return { h, c, l: (max + min) / 2 };
}

const toHex = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');

/**
 * The two strongest hues of a logo's pixels (RGBA, 4 bytes a pixel), or
 * null when it has none: a black, white or grey logo leaves the party
 * palette in place. Each color is the average of the pixels of its hue, so it
 * is a color the logo really uses.
 */
export function dominantColors(rgba: Uint8Array, source = 'logo'): StatedColors | null {
  const BINS = 24;
  const bins = Array.from({ length: BINS }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let counted = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    counted++;
    const { h, c, l } = hcl(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (c < 0.18 || l < 0.08 || l > 0.92) continue;
    const bin = bins[Math.floor(h / (360 / BINS)) % BINS];
    bin.w += c;
    bin.r += rgba[i] * c;
    bin.g += rgba[i + 1] * c;
    bin.b += rgba[i + 2] * c;
  }
  if (!counted) return null;
  // Neighbouring bins are one hue: merge each with the next before ranking.
  const merged = bins.map((b, i) => {
    const n = bins[(i + 1) % BINS];
    return { i, w: b.w + n.w, r: b.r + n.r, g: b.g + n.g, b: b.b + n.b };
  });
  const ranked = [...merged].sort((a, b) => b.w - a.w);
  const first = ranked[0];
  // A hue must cover a fair share of the logo to count, not a stray edge.
  if (first.w < counted * 0.04) return null;
  const color = (x: { w: number; r: number; g: number; b: number }) => `#${toHex(x.r / x.w)}${toHex(x.g / x.w)}${toHex(x.b / x.w)}`;
  const apart = (a: number, b: number) => {
    const d = Math.abs(a - b) % BINS;
    return Math.min(d, BINS - d) >= 3;
  };
  const second = ranked.find((x) => x !== first && apart(x.i, first.i) && x.w >= first.w * 0.15);
  return { brand: color(first), ...(second ? { accent: color(second) } : {}), words: source };
}
