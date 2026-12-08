import type { Background, ThemeInput } from '@campaignsites/site-spec';
import { bestOn, contrast, ensureContrast, hexToOklch, mix, oklchToHex } from './color';
import { DIRECTION_SPECS } from './directions';

const WHITE = '#ffffff';

/** Minimum ratios we hold every theme to (WCAG 2.x AA). */
export const MIN_TEXT = 4.5;
export const MIN_LARGE = 3;

export interface ContrastCheck {
  context: Background | 'dark-surface' | 'dark-alt';
  pair: string;
  ratio: number;
  min: number;
}

export interface ContextTokens {
  bg: string;
  fg: string;
  muted: string;
  line: string;
  /** Highlight color for eyebrows, rules and large display accents. */
  hl: string;
  link: string;
  btnBg: string;
  btnFg: string;
  /** Secondary emphasis fill (badges, progress tracks). */
  soft: string;
  softFg: string;
  focus: string;
}

export interface Theme {
  input: ThemeInput;
  palette: {
    brand: string;
    brandText: string;
    accent: string;
    ink: string;
    deep: string;
    surface: string;
    alt: string;
  };
  contexts: Record<Background, ContextTokens>;
  dark?: { surface: ContextTokens; alt: ContextTokens };
  checks: ContrastCheck[];
  /** Colors the engine had to move to pass contrast. */
  adjustments: string[];
  css: string;
}

/** How far a card tints its background toward the text color (--card-bg in cards.css). */
const CARD_TINT = 0.045;

function buildContext(
  name: ContrastCheck['context'],
  bgIn: string,
  p: { ink: string; brandText: string; accent: string; deep: string; surface: string },
  checks: ContrastCheck[],
  adjustments: string[]
): ContextTokens {
  // Pick the text color, then move the band color if neither ink nor white reaches AA.
  let bg = bgIn;
  let fg = bestOn(bg, [p.ink, WHITE]);
  if (contrast(fg, bg) < MIN_TEXT) {
    const moved = ensureContrast(bg, fg, MIN_TEXT);
    adjustments.push(`${name}: background ${bg} → ${moved} so text reaches ${MIN_TEXT}:1`);
    bg = moved;
    fg = bestOn(bg, [p.ink, WHITE]);
  }
  // Cards tint the background toward the text color, which only lowers contrast: text has to
  // hold on the card too, so move the band a little further where it does not.
  const onCard = (b: string) => contrast(fg, mix(b, fg, CARD_TINT));
  if (onCard(bg) < MIN_TEXT) {
    let moved = bg;
    for (let target = MIN_TEXT; onCard(moved) < MIN_TEXT && target < 21; target += 0.1) moved = ensureContrast(bg, fg, target);
    adjustments.push(`${name}: background ${bg} → ${moved} so text on cards reaches ${MIN_TEXT}:1`);
    bg = moved;
  }
  const light = fg !== WHITE;
  // Colored text is checked against the card tint, so it holds on the band as well.
  const card = mix(bg, fg, CARD_TINT);
  // Blend toward the text color, which passes on both, until the color passes on the band and
  // on the card. (A color darker than the text on a dark band does better on the card, not worse.)
  const passes = (c: string) => Math.min(contrast(c, card), contrast(c, bg)) >= MIN_TEXT;
  const readable = (c: string) => {
    for (let t = 0; t <= 1; t += 0.05) {
      const m = mix(c, fg, t);
      if (passes(m)) return m;
    }
    return fg;
  };
  const muted = readable(mix(fg, bg, 0.3));
  const line = mix(bg, fg, light ? 0.16 : 0.26);

  // Highlight: the brand on light surfaces, the accent on colored bands when it holds up.
  let hl: string;
  if (light && (name === 'surface' || name === 'alt' || name === 'dark-surface')) hl = ensureContrast(p.brandText, card, MIN_TEXT);
  else if (contrast(p.accent, card) >= MIN_TEXT) hl = p.accent;
  else if (contrast(p.accent, bg) >= MIN_LARGE) hl = readable(ensureContrast(p.accent, card, MIN_TEXT));
  else hl = fg;
  hl = readable(hl);

  const link = light ? readable(ensureContrast(p.brandText, card, MIN_TEXT)) : fg;

  // Primary button: the accent wherever it stands apart from the background.
  let btnBg = contrast(p.accent, bg) >= 1.35 ? p.accent : light ? p.deep : WHITE;
  let btnFg = bestOn(btnBg, [p.ink, WHITE]);
  if (contrast(btnFg, btnBg) < MIN_TEXT) {
    const moved = ensureContrast(btnBg, btnFg, MIN_TEXT);
    adjustments.push(`${name}: button ${btnBg} → ${moved}`);
    btnBg = moved;
    btnFg = bestOn(btnBg, [p.ink, WHITE]);
  }

  const soft = mix(bg, light ? p.brandText : WHITE, light ? 0.1 : 0.14);
  const softFg = ensureContrast(fg, soft, MIN_TEXT);
  const focus = light ? ensureContrast(p.brandText, bg, MIN_LARGE) : contrast(p.accent, bg) >= MIN_LARGE ? p.accent : WHITE;

  checks.push(
    { context: name, pair: 'text', ratio: contrast(fg, bg), min: MIN_TEXT },
    { context: name, pair: 'muted text', ratio: contrast(muted, bg), min: MIN_TEXT },
    { context: name, pair: 'link', ratio: contrast(link, bg), min: MIN_TEXT },
    { context: name, pair: 'highlight', ratio: contrast(hl, bg), min: MIN_TEXT },
    { context: name, pair: 'text on cards', ratio: Math.min(...[fg, muted, hl, link].map((c) => contrast(c, card))), min: MIN_TEXT },
    { context: name, pair: 'button label', ratio: contrast(btnFg, btnBg), min: MIN_TEXT },
    { context: name, pair: 'badge text', ratio: contrast(softFg, soft), min: MIN_TEXT },
    { context: name, pair: 'focus ring', ratio: contrast(focus, bg), min: MIN_LARGE }
  );
  return { bg, fg, muted, line, hl, link, btnBg, btnFg, soft, softFg, focus };
}

function contextVars(t: ContextTokens): string {
  return [
    `--bg:${t.bg}`,
    `--fg:${t.fg}`,
    `--muted:${t.muted}`,
    `--line:${t.line}`,
    `--hl:${t.hl}`,
    `--link:${t.link}`,
    `--btn-bg:${t.btnBg}`,
    `--btn-fg:${t.btnFg}`,
    `--soft:${t.soft}`,
    `--soft-fg:${t.softFg}`,
    `--focus:${t.focus}`,
  ].join(';');
}

/** Turn the spec's theme input into contrast-checked tokens and a scoped stylesheet. */
export function buildTheme(input: ThemeInput, scope = '.cs-site'): Theme {
  const dir = DIRECTION_SPECS[input.direction];
  const brand = input.brand.toLowerCase();
  const b = hexToOklch(brand);
  const hue = b.h;

  const paperHue = dir.surface.hue ?? hue;
  const surface = oklchToHex({ l: dir.surface.l, c: dir.surface.c, h: paperHue });
  const alt = oklchToHex({ l: dir.surface.altL, c: dir.surface.altC, h: paperHue });
  // PW-240: on a dark direction the ink still reads on light bands (accent, brand), measured against white,
  // and the deep band is darker than the page so it still stands apart.
  const ink = ensureContrast(input.ink ?? oklchToHex({ l: 0.21, c: Math.min(0.045, b.c * 0.3), h: hue }), dir.dark ? WHITE : surface, 12);
  const deep = dir.dark
    ? oklchToHex({ l: 0.105, c: Math.min(0.05, b.c * 0.4), h: hue })
    : input.ink
      ? oklchToHex({ ...hexToOklch(input.ink), l: Math.min(0.28, hexToOklch(input.ink).l + 0.04) })
      : oklchToHex({ l: 0.25, c: Math.min(0.09, b.c * 0.5), h: hue });
  const brandText = ensureContrast(brand, surface, MIN_TEXT);
  const accent = input.accent.toLowerCase();

  const checks: ContrastCheck[] = [];
  const adjustments: string[] = [];
  if (brandText !== brand) adjustments.push(`brand as text ${brand} → ${brandText}`);
  const p = { ink, brandText, accent, deep, surface };

  const contexts: Record<Background, ContextTokens> = {
    surface: buildContext('surface', surface, p, checks, adjustments),
    alt: buildContext('alt', alt, p, checks, adjustments),
    brand: buildContext('brand', brand, p, checks, adjustments),
    deep: buildContext('deep', deep, p, checks, adjustments),
    accent: buildContext('accent', accent, p, checks, adjustments),
  };

  let dark: Theme['dark'];
  if (input.allowDark && !dir.dark) {
    const ds = oklchToHex({ l: 0.18, c: Math.min(0.03, b.c * 0.2), h: hue });
    const da = oklchToHex({ l: 0.23, c: Math.min(0.04, b.c * 0.25), h: hue });
    const dp = { ...p, brandText: ensureContrast(brand, ds, MIN_TEXT) };
    dark = {
      surface: buildContext('dark-surface', ds, dp, checks, adjustments),
      alt: buildContext('dark-alt', da, dp, checks, adjustments),
    };
  }

  const root = [
    `--cs-font-display:${dir.fonts.display}`,
    `--cs-font-body:${dir.fonts.body}`,
    ...Object.entries(dir.vars).map(([k, v]) => `${k}:${v}`),
    `--cs-brand:${brand}`,
    `--cs-brand-text:${brandText}`,
    `--cs-accent:${accent}`,
    `--cs-ink:${ink}`,
    // The text on the page itself: the ink, except on a dark direction (PW-240).
    `--cs-text:${contexts.surface.fg}`,
    `--cs-deep:${deep}`,
    `--cs-surface:${surface}`,
    `--cs-alt:${alt}`,
    `--cs-line:${contexts.surface.line}`,
    `--cs-line-strong:${mix(surface, dir.dark ? WHITE : ink, 0.32)}`,
    `--cs-shadow-ink:${dir.dark ? '#000000' : ink}`,
    `--accent:${contexts.surface.hl}`,
  ].join(';');

  const bgRule = (bg: Background) =>
    `${scope} [data-bg="${bg}"]${bg === 'surface' ? `,${scope}` : ''}{${contextVars(contexts[bg])}}`;
  let css = `${scope}{${root}}\n${(['surface', 'alt', 'brand', 'deep', 'accent'] as const).map(bgRule).join('\n')}\n`;
  if (dark) {
    css += `@media (prefers-color-scheme: dark){${scope}[data-allow-dark]{--cs-shadow-ink:#000}${scope}[data-allow-dark],${scope}[data-allow-dark] [data-bg="surface"]{${contextVars(dark.surface)}}${scope}[data-allow-dark] [data-bg="alt"]{${contextVars(dark.alt)}}}\n`;
  }

  return {
    input,
    palette: { brand, brandText, accent, ink, deep, surface, alt },
    contexts,
    dark,
    checks,
    adjustments,
    css,
  };
}
