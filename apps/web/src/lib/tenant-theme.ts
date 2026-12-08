import { campaignAccent, readableForeground, shade } from '@campaignsites/design-tokens';

export interface TenantTheme {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  sidebarFrom: string;
  sidebarTo: string;
  topbarBg: string;
  logoUrl: string | null;
  faviconUrl: string | null;
}

export const DEFAULT_THEME: TenantTheme = {
  primaryColor: '#2563eb',
  secondaryColor: '#7c3aed',
  accentColor: '#93c5fd',
  sidebarFrom: '#0f172a',
  sidebarTo: '#1e293b',
  topbarBg: '#ffffff',
  logoUrl: null,
  faviconUrl: null,
};

export const PARTY_THEMES: Record<string, Partial<TenantTheme>> = {
  REPUBLICAN:  { primaryColor: '#dc2626', secondaryColor: '#ef4444', accentColor: '#fca5a5', sidebarFrom: '#7f1d1d', sidebarTo: '#991b1b' },
  DEMOCRAT:    { primaryColor: '#1d4ed8', secondaryColor: '#2563eb', accentColor: '#93c5fd', sidebarFrom: '#1e3a8a', sidebarTo: '#1d4ed8' },
  LIBERTARIAN: { primaryColor: '#b45309', secondaryColor: '#d97706', accentColor: '#fcd34d', sidebarFrom: '#78350f', sidebarTo: '#92400e' },
  GREEN:       { primaryColor: '#15803d', secondaryColor: '#16a34a', accentColor: '#86efac', sidebarFrom: '#14532d', sidebarTo: '#166534' },
  INDEPENDENT: { primaryColor: '#475569', secondaryColor: '#64748b', accentColor: '#cbd5e1', sidebarFrom: '#1e293b', sidebarTo: '#334155' },
  NONPARTISAN: { primaryColor: '#1e40af', secondaryColor: '#3b82f6', accentColor: '#bfdbfe', sidebarFrom: '#0f172a', sidebarTo: '#1e3a8a' },
  OTHER:       { primaryColor: '#7c3aed', secondaryColor: '#8b5cf6', accentColor: '#ddd6fe', sidebarFrom: '#4c1d95', sidebarTo: '#5b21b6' },
};

/** Merge partial theme onto base, skipping null/undefined/empty string values */
export function mergeTheme(base: TenantTheme, override?: Partial<TenantTheme> | null): TenantTheme {
  if (!override) return base;
  const result = { ...base };
  for (const key of Object.keys(override) as Array<keyof TenantTheme>) {
    const val = override[key];
    if (val !== null && val !== undefined && val !== '') {
      (result as any)[key] = val;
    }
  }
  return result;
}

/** Extract theme fields from a branding JSON object */
export function themeFromBranding(branding: Record<string, any> | null | undefined): Partial<TenantTheme> {
  if (!branding) return {};
  const result: Partial<TenantTheme> = {};
  const fields: Array<keyof TenantTheme> = [
    'primaryColor', 'secondaryColor', 'accentColor',
    'sidebarFrom', 'sidebarTo', 'topbarBg',
    'logoUrl', 'faviconUrl',
  ];
  for (const field of fields) {
    const val = branding[field];
    if (val !== undefined) {
      (result as any)[field] = val;
    }
  }
  return result;
}

/*
 * The colour maths (WCAG luminance, contrast, shading) lives in
 * @campaignsites/design-tokens, shared with the mobile app. Re-exported here
 * for the portal's existing callers.
 */
export { readableForeground, shade };

/** The surface tenant colours sit on in the portal. */
const PORTAL_SURFACE = '#ffffff';

/**
 * The primary colour the portal actually paints, and whether it differs from
 * the tenant's own: a colour that cannot reach 4.5:1 against white (as link
 * text, and under a button label) is replaced by the nearest darker step of it.
 * Every party default passes unchanged.
 */
export function portalPrimary(color: string) {
  return campaignAccent(color, PORTAL_SURFACE);
}

/**
 * Convert a TenantTheme into CSS custom property key-value pairs.
 *
 * `--t-primary` is the tenant's primary after the contrast rule (portalPrimary),
 * so `text-brand` links and `bg-brand` buttons are readable whatever was chosen.
 *
 * The derived entries (`-fg`, `-hover`, `-ring`) exist so a component can render
 * a themed button without knowing anything about the tenant's palette. Without
 * them every call site would have to hardcode `bg-blue-600 hover:bg-blue-700`,
 * which is exactly why 39 primary buttons in the tenant portal stayed platform
 * blue while the sidebar beside them turned red.
 */
export function buildCssVars(theme: TenantTheme): Record<string, string> {
  const { accent: p, onAccent } = portalPrimary(theme.primaryColor);
  return {
    '--t-primary': p,
    '--t-primary-fg': onAccent,
    '--t-primary-hover': shade(p, 0.86),
    '--t-primary-ring': shade(p, 1.55),
    /*
     * A tint ramp, so a themed surface has more than one note to work with.
     *
     * The tenant tree used `bg-blue-50` for washes, `border-blue-200` for
     * outlines and `text-blue-700` for emphasis — 130 utilities across the four
     * shades. Without derived tints those either stay platform blue beside a
     * themed button, or every call site has to invent its own opacity.
     */
    '--t-primary-50': shade(p, 1.88),
    '--t-primary-100': shade(p, 1.78),
    '--t-primary-200': shade(p, 1.6),
    '--t-primary-300': shade(p, 1.35),
    '--t-primary-800': shade(p, 0.72),
    '--t-primary-900': shade(p, 0.58),
    '--t-secondary': theme.secondaryColor,
    '--t-accent': theme.accentColor,
    '--t-sidebar-from': theme.sidebarFrom,
    '--t-sidebar-to': theme.sidebarTo,
    '--t-topbar-bg': theme.topbarBg,
  };
}
