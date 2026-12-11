/**
 * @campaignsites/design-tokens: one source for the web portal's Tailwind tokens
 * and the mobile app's theme, and the WCAG contrast rule both use to keep a
 * campaign's colour readable, and the brand's emoji (emoji.ts).
 */

export * from './contrast';
export { ADMIN, AREA, NOTICE, SIGN, STAGE, noticeEmoji } from './emoji';
export * as web from './web';
export * as app from './app';
