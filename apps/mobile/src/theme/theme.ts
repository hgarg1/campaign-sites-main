/**
 * The app's typed theme, built from the shared design tokens
 * (packages/design-tokens, docs/MOBILE_APP_PLAN.md §5.3–5.4).
 *
 * Styling decision (§5.3, "choose in phase 2"): a typed StyleSheet theme, not
 * NativeWind. NativeWind's stable release (4.x) predates React Native 0.88 and
 * its 5.x line is still a release candidate; a typed object has fewer moving
 * parts and lets the contrast rule pick the accent at runtime.
 *
 * Two layers: neutral platform chrome, and an accent. The accent is the
 * campaign's colour when a campaign is open, made readable on the surface by
 * the same contrast rule as the web (campaignAccent), else the platform blue.
 * Status colours never take the accent.
 */
import { app, campaignAccent, parseHex, type ColorMode } from '@campaignsites/design-tokens';

export type Theme = {
  mode: ColorMode;
  colors: app.BasePalette & {
    success: string;
    warning: string;
    danger: string;
    accent: string;
    onAccent: string;
  };
  /** True when the campaign's own colour was replaced by a readable step of it. */
  accentAdjusted: boolean;
  type: typeof app.typeScale;
  radii: typeof app.radii;
  space: (steps: number) => number;
  screenMargin: number;
};

export function buildTheme(mode: ColorMode, campaignColor?: string | null): Theme {
  const base = app.base[mode];
  // A campaign's colour is free text on the web; one that isn't #rgb/#rrggbb
  // ("red", rgb(), a typo) can't be checked for contrast, so the platform blue stands in.
  const own = campaignColor && parseHex(campaignColor) ? campaignColor : null;
  const accent = campaignAccent(own ?? base.platformAccent, base.surface);
  return {
    mode,
    colors: { ...base, ...app.status[mode], accent: accent.accent, onAccent: accent.onAccent },
    accentAdjusted: Boolean(own) && accent.adjusted,
    type: app.typeScale,
    radii: app.radii,
    space: (steps) => steps * app.spacing.unit,
    screenMargin: app.spacing.screen,
  };
}
