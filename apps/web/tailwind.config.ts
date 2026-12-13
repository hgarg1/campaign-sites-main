import type { Config } from 'tailwindcss';
import { web } from '@campaignsites/design-tokens';

/**
 * Design tokens.
 *
 * `theme.extend` was empty, so every colour, duration and elevation decision was
 * made independently at ~5,000 call sites. The measurable results: 11 distinct
 * animation durations, four competing corner radii, no elevation ladder, and a
 * white-label theme that reached two components while 39 `bg-blue-600` buttons
 * stayed blue for a Republican tenant.
 *
 * Tokens here are additive — nothing existing changes meaning. They give new and
 * migrated code one place to agree with. The values live in
 * packages/design-tokens (src/web.ts, with the reasons for each), which the
 * mobile app's theme is built from too.
 */

/**
 * `darkMode: 'class'` is deliberate and load-bearing.
 *
 * Tailwind's default is 'media', which compiled `body { dark:bg-gray-950 }` into
 * an unconditional `@media (prefers-color-scheme: dark)` rule. Every visitor on a
 * dark OS got a near-black page behind the admin and tenant portals, neither of
 * which has a single `dark:` variant — and `layout.tsx`'s theme script toggled a
 * `.dark` class that matched nothing, so it could not be overridden.
 *
 * With 'class', a `dark:` variant applies only under a `.dark` class, and
 * nothing adds one: the app is light only (layout.tsx clears an old stored
 * dark preference). The few `dark:` variants left on marketing pages are inert.
 */
const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        /**
         * The tenant's own colour, not ours.
         *
         * Bound to the `--t-*` custom properties that `buildCssVars()` already
         * writes onto the portal shell, with the platform blue as the fallback
         * so these classes are safe on pages that never set a tenant theme.
         * `bg-brand` is what `bg-blue-600` should have been.
         */
        brand: web.brandColors,
      },

      /**
       * The rungs the scale was missing.
       *
       * `text-sm` and `text-xs` carry 1,836 of the 2,440 sizing utilities in the
       * app — 75% of all typography sits at 12 or 14px, and `text-base` appears
       * 13 times. Dense is the right call for an operator tool, but a scale with
       * no middle cannot express hierarchy inside a card: heading, value and
       * caption all land on `text-sm`, separated only by weight and colour.
       *
       * These are additive. `xs` and `sm` keep their sizes — redefining either
       * would move 1,836 call sites at once — and gain tracking, which is what
       * separates dense from cramped at those sizes. `2xs` and `md` fill the gaps
       * above and below.
       */
      fontSize: web.fontSize,

      /**
       * One elevation ladder instead of four unrelated shadows.
       *
       * Each step is a tight ambient shadow plus a softer diffuse one, so cards
       * read as lifted rather than outlined. `raised` is the resting state for a
       * card, `overlay` for a popover, `modal` for a dialog — the name says where
       * it belongs, which `shadow-xl` never did.
       */
      boxShadow: web.boxShadow,

      /**
       * Three durations, chosen by distance travelled.
       *
       * A colour swap and a full-screen dialog were both running at 300ms. Short
       * moves should finish before they are noticed; long ones need time to be
       * followed.
       */
      transitionDuration: web.transitionDuration,

      /**
       * Two curves with opposite jobs.
       *
       * `enter` decelerates into place; `exit` accelerates away. `emphasis`
       * overshoots slightly and is reserved for a state change worth noticing —
       * a proposal resolving, not a dropdown opening.
       */
      transitionTimingFunction: web.easing,

      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'fade-in-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.97)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'slide-in-right': {
          from: { transform: 'translateX(100%)' },
          to: { transform: 'translateX(0)' },
        },
        /** Sweeps a highlight across a skeleton — calmer than a pulsing block. */
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },

      animation: {
        'fade-in': 'fade-in 200ms cubic-bezier(0.16, 1, 0.3, 1)',
        'fade-in-up': 'fade-in-up 200ms cubic-bezier(0.16, 1, 0.3, 1)',
        'scale-in': 'scale-in 200ms cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-in-right': 'slide-in-right 320ms cubic-bezier(0.16, 1, 0.3, 1)',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
  plugins: [],
};

export default config;
