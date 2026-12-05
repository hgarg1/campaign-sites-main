import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * PW-109: verifies release preview tokens issued by the web app
 * (apps/web/src/lib/preview-token.ts; keep the two in step).
 *
 * `v1.<releaseId>.<expiresAtUnix>.<sig>`, sig = base64url HMAC-SHA256 with a
 * key derived from RENDERER_SECRET under a fixed label.
 */

export const PREVIEW_COOKIE = 'cs_release_preview';

function sign(payload: string, secret: string): string {
  const key = createHmac('sha256', secret).update('campaign-sites release preview v1').digest();
  return createHmac('sha256', key).update(payload).digest('base64url');
}

/** Seconds until expiry for a valid token for this release, or null. */
export function checkPreviewToken(
  token: string | null | undefined,
  releaseId: string,
  opts: { now?: number; secret?: string } = {},
): number | null {
  const secret = opts.secret ?? process.env.RENDERER_SECRET;
  if (!token || !secret || secret.length < 32) return null;
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1' || parts[1] !== releaseId || !/^\d{1,12}$/.test(parts[2])) return null;
  const remaining = Number(parts[2]) - Math.floor((opts.now ?? Date.now()) / 1000);
  if (remaining <= 0) return null;
  const want = Buffer.from(sign(parts.slice(0, 3).join('.'), secret));
  const given = Buffer.from(parts[3]);
  return want.length === given.length && timingSafeEqual(want, given) ? remaining : null;
}
