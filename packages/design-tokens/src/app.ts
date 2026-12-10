/**
 * The mobile app's theme values (docs/MOBILE_APP_PLAN.md §5.4), light and dark.
 * The slate greys and platform blue are the web portal's, so the two read as
 * one product. Contrast is checked by the tests, not assumed.
 */

import type { ColorMode } from './contrast';

export type BasePalette = {
  background: string;
  surface: string;
  /** Dividers and card edges: decoration, quiet on purpose. */
  border: string;
  /** The edge that shows where a control is (a field, an unselected choice): 3:1 on the grounds (WCAG 1.4.11). */
  control: string;
  raised: string;
  text: string;
  textSecondary: string;
  caption: string;
  /** The accent when there is no campaign: sign-in, settings, the admin workspace. */
  platformAccent: string;
};

export const base: Record<ColorMode, BasePalette> = {
  light: {
    background: '#f8fafc',
    surface: '#ffffff',
    border: '#e2e8f0',
    control: '#7f8ea3',
    raised: '#ffffff',
    text: '#0f172a',
    textSecondary: '#475569',
    caption: '#64748b',
    platformAccent: '#2563eb',
  },
  dark: {
    background: '#020617',
    surface: '#0f172a',
    border: '#1e293b',
    control: '#64748b',
    raised: '#1e293b',
    text: '#f1f5f9',
    textSecondary: '#94a3b8',
    caption: '#94a3b8',
    platformAccent: '#60a5fa',
  },
};

/**
 * Status colours are fixed, the same in every campaign, and always shown with
 * an icon and a word, so a Republican campaign's red buttons never read as errors.
 */
export const status: Record<ColorMode, { success: string; warning: string; danger: string }> = {
  light: { success: '#15803d', warning: '#b45309', danger: '#b91c1c' },
  dark: { success: '#4ade80', warning: '#fbbf24', danger: '#f87171' },
};

/** The admin workspace's fixed chrome, so nobody mistakes it for a campaign workspace. */
export const platformAdmin = {
  chromeFrom: '#0f172a',
  chromeTo: '#1e293b',
  band: '#f59e0b',
  onBand: '#0f172a',
} as const;

/**
 * Each party's campaign accent: the web's party primary in light mode, and a
 * lighter step for dark mode, where every party primary fails as text on the
 * dark surface. An organization's own colour goes through campaignAccent().
 */
export const partyAccents: Record<string, Record<ColorMode, string>> = {
  DEMOCRAT: { light: '#1d4ed8', dark: '#60a5fa' },
  REPUBLICAN: { light: '#dc2626', dark: '#f87171' },
  LIBERTARIAN: { light: '#b45309', dark: '#fbbf24' },
  GREEN: { light: '#15803d', dark: '#4ade80' },
  INDEPENDENT: { light: '#475569', dark: '#94a3b8' },
  NONPARTISAN: { light: '#1e40af', dark: '#60a5fa' },
  OTHER: { light: '#7c3aed', dark: '#a78bfa' },
};

/** Platform text styles, in points; scaled by Dynamic Type / font scale up to 200%. */
export const typeScale = {
  largeTitle: 34,
  title: 22,
  headline: 17,
  body: 17,
  subhead: 15,
  footnote: 13,
  caption: 12,
} as const;

export const radii = { card: 12, button: 10, sheet: 20, chip: 999 } as const;

/** A 4-point grid, with 16-point screen margins. */
export const spacing = { unit: 4, screen: 16 } as const;

/** Milliseconds; all motion is off under Reduce Motion. */
export const motion = { feedback: 150, screen: 250 } as const;
