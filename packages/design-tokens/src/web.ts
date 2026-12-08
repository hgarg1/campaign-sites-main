/**
 * The web portal's tokens, read by apps/web/tailwind.config.ts. They moved here
 * unchanged from that file (the reasons for each are kept with them) so the
 * mobile app's theme is built from the same values.
 */

/**
 * The tenant's own colour, bound to the `--t-*` custom properties that
 * `buildCssVars()` writes onto the portal shell, with the platform blue as the
 * fallback so these classes are safe on pages that never set a tenant theme.
 * `bg-brand` is what `bg-blue-600` should have been. The tint ramp is numbered
 * to match the Tailwind palette it replaces: `bg-blue-50` becomes `bg-brand-50`.
 */
export const brandColors = {
  DEFAULT: 'var(--t-primary, #2563eb)',
  fg: 'var(--t-primary-fg, #ffffff)',
  hover: 'var(--t-primary-hover, #1d4ed8)',
  ring: 'var(--t-primary-ring, #93c5fd)',
  soft: 'var(--t-accent, #93c5fd)',
  secondary: 'var(--t-secondary, #7c3aed)',
  50: 'var(--t-primary-50, #eff6ff)',
  100: 'var(--t-primary-100, #dbeafe)',
  200: 'var(--t-primary-200, #bfdbfe)',
  300: 'var(--t-primary-300, #93c5fd)',
  600: 'var(--t-primary, #2563eb)',
  700: 'var(--t-primary-hover, #1d4ed8)',
  800: 'var(--t-primary-800, #1e40af)',
  900: 'var(--t-primary-900, #1e3a8a)',
} as const;

/**
 * The rungs the type scale was missing. `xs` and `sm` keep their sizes and gain
 * tracking (what separates dense from cramped); `2xs` and `md` fill the gaps.
 */
export const fontSize = {
  '2xs': ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.02em' }], // 11px
  xs: ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.01em' }], // 12px
  sm: ['0.875rem', { lineHeight: '1.35rem', letterSpacing: '0.005em' }], // 14px
  md: ['0.9375rem', { lineHeight: '1.45rem' }], // 15px — the missing step
} satisfies Record<string, [string, Record<string, string>]>;

/**
 * One elevation ladder: a tight ambient shadow plus a softer diffuse one.
 * `raised` for a resting card, `overlay` for a popover, `modal` for a dialog.
 */
export const boxShadow = {
  raised: '0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.06)',
  floating: '0 2px 4px -1px rgb(15 23 42 / 0.05), 0 6px 16px -4px rgb(15 23 42 / 0.10)',
  overlay: '0 4px 8px -2px rgb(15 23 42 / 0.06), 0 16px 32px -8px rgb(15 23 42 / 0.14)',
  modal: '0 8px 16px -4px rgb(15 23 42 / 0.08), 0 32px 64px -16px rgb(15 23 42 / 0.20)',
} as const;

/** Three durations, chosen by distance travelled. */
export const transitionDuration = {
  fast: '120ms', // hover, focus, colour — imperceptible by design
  base: '200ms', // the default for anything that moves a small distance
  slow: '320ms', // dialogs, drawers, anything crossing the viewport
} as const;

/**
 * `enter` decelerates into place; `exit` accelerates away; `emphasis`
 * overshoots slightly, for a state change worth noticing. DEFAULT is `enter`,
 * so every `transition-*` utility that names no curve gets it.
 */
export const easing = {
  DEFAULT: 'cubic-bezier(0.16, 1, 0.3, 1)',
  enter: 'cubic-bezier(0.16, 1, 0.3, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  emphasis: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
} as const;
