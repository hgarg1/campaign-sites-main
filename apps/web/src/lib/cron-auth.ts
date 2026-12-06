import { timingSafeEqual } from 'node:crypto';

/**
 * Scheduled routes (Vercel Schedules with a `path` target) are public URLs, so
 * each checks `Authorization: Bearer $CRON_SECRET`. Without a configured
 * secret the route stays closed rather than open.
 */
export function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = Buffer.from(request.headers.get('authorization') ?? '');
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
