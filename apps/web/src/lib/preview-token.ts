import { createHmac, timingSafeEqual } from 'node:crypto';
import { rendererSecret } from '@campaignsites/provisioning-core';
import { previewHost } from '@/lib/site-address';

/**
 * PW-109: short-lived links to a release that is not live.
 *
 * Token: `v1.<releaseId>.<expiresAtUnix>.<sig>`, where sig is base64url
 * HMAC-SHA256 over the first three parts. The key is derived from
 * RENDERER_SECRET (both projects hold it) with a fixed label, so a preview
 * token can never double as the renderer's bearer secret. The renderer checks
 * it in its proxy (apps/sites/src/lib/preview-token.ts, same format).
 */

export const PREVIEW_TTL_SECONDS = 2 * 60 * 60;
const RELEASE_ID = /^[a-z0-9]{20,32}$/;

function previewKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('campaign-sites release preview v1').digest();
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', previewKey(secret)).update(payload).digest('base64url');
}

export function issuePreviewToken(
  releaseId: string,
  opts: { now?: number; ttlSeconds?: number; secret?: string | null } = {},
): { token: string; expiresAt: Date } {
  const secret = opts.secret === undefined ? rendererSecret() : opts.secret;
  if (!secret) throw new Error('RENDERER_SECRET is not configured');
  if (!RELEASE_ID.test(releaseId)) throw new Error('Invalid release id');
  const exp = Math.floor((opts.now ?? Date.now()) / 1000) + (opts.ttlSeconds ?? PREVIEW_TTL_SECONDS);
  const payload = `v1.${releaseId}.${exp}`;
  return { token: `${payload}.${sign(payload, secret)}`, expiresAt: new Date(exp * 1000) };
}

/** True only for an unexpired token issued for exactly this release. */
export function verifyPreviewToken(token: string, releaseId: string, opts: { now?: number; secret?: string | null } = {}): boolean {
  const secret = opts.secret === undefined ? rendererSecret() : opts.secret;
  if (!secret) return false;
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1' || parts[1] !== releaseId || !/^\d{1,12}$/.test(parts[2])) return false;
  if (Number(parts[2]) * 1000 <= (opts.now ?? Date.now())) return false;
  const want = Buffer.from(sign(parts.slice(0, 3).join('.'), secret));
  const given = Buffer.from(parts[3]);
  return want.length === given.length && timingSafeEqual(want, given);
}

/** ADD-18: `page` (a spec page slug) opens the preview on that page; the token works on any path of the host. */
export function previewUrl(releaseId: string, token: string, page = ''): string {
  const path = /^[a-z0-9-]{1,40}$/.test(page) ? `/${page}` : '/';
  return `https://${previewHost(releaseId)}${path}?token=${encodeURIComponent(token)}`;
}
