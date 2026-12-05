import { z } from 'zod';

/**
 * PW-112: donate links carry an amount and a tracking code only in the form
 * each processor documents:
 *   - ActBlue: `amount`, `refcode` (help.actblue.com, "Refcodes")
 *   - WinRed: `amount`, `sc` (support.winred.com, "Use URL parameters")
 *   - Anedot: `amount`, `sc` (help.anedot.com, "URL Parameters")
 * Links to any other host are returned unchanged.
 */
export const DONATION_PROCESSORS = {
  'secure.actblue.com': { name: 'ActBlue', amount: 'amount', refcode: 'refcode' },
  'secure.winred.com': { name: 'WinRed', amount: 'amount', refcode: 'sc' },
  'secure.anedot.com': { name: 'Anedot', amount: 'amount', refcode: 'sc' },
} as const;

/** A tracking code: short, URL-safe, no spaces. */
export const refcode = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Letters, numbers, - and _ only (up to 40)');

export function donateLink(base: string, params: { amount?: number; refcode?: string } = {}): string {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return base; // a site path such as /donate
  }
  const processor = DONATION_PROCESSORS[url.hostname as keyof typeof DONATION_PROCESSORS];
  if (!processor) return base;
  if (params.amount !== undefined) url.searchParams.set(processor.amount, String(params.amount));
  if (params.refcode && refcode.safeParse(params.refcode).success) url.searchParams.set(processor.refcode, params.refcode);
  return url.toString();
}
