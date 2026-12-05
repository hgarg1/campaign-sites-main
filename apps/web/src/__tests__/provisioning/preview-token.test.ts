/**
 * @jest-environment node
 */

import { issuePreviewToken, previewUrl, verifyPreviewToken } from '@/lib/preview-token';

const secret = 'x'.repeat(40);
const id = 'clrelease0000000000000001';
/** Same vector as apps/sites/test/preview-token.test.ts: both sides must agree. */
const VECTOR = 'v1.clrelease0000000000000001.4102444800.GbWAuaqgZ238bVLAmYG1XKuUUiaZPY2QwbptIIxhayA';

describe('release preview tokens (PW-109)', () => {
  it('matches the shared vector the renderer verifies', () => {
    const now = (4102444800 - 7200) * 1000;
    expect(issuePreviewToken(id, { secret, now }).token).toBe(VECTOR);
    expect(verifyPreviewToken(VECTOR, id, { secret, now })).toBe(true);
  });

  it('expires', () => {
    const now = Date.UTC(2026, 11, 4);
    const { token, expiresAt } = issuePreviewToken(id, { secret, now, ttlSeconds: 60 });
    expect(expiresAt.getTime()).toBe(now + 60_000);
    expect(verifyPreviewToken(token, id, { secret, now: now + 59_000 })).toBe(true);
    expect(verifyPreviewToken(token, id, { secret, now: now + 60_000 })).toBe(false);
  });

  it('is bound to one release and to the secret', () => {
    const { token } = issuePreviewToken(id, { secret });
    expect(verifyPreviewToken(token, 'clrelease0000000000000002', { secret })).toBe(false);
    expect(verifyPreviewToken(token, id, { secret: 'y'.repeat(40) })).toBe(false);
    expect(verifyPreviewToken(token.slice(0, -2) + 'AA', id, { secret })).toBe(false);
    expect(verifyPreviewToken(token.replace(/\.\d+\./, '.9999999999.'), id, { secret })).toBe(false);
    expect(verifyPreviewToken(secret, id, { secret })).toBe(false);
  });

  it('refuses to issue without a secret or for a malformed id', () => {
    expect(() => issuePreviewToken(id, { secret: null })).toThrow(/RENDERER_SECRET/);
    expect(() => issuePreviewToken('../etc', { secret })).toThrow(/release id/);
  });

  it('links to the release preview host', () => {
    expect(previewUrl(id, 'a.b')).toBe(`https://${id}.preview.campaign-sites.com/?token=a.b`);
  });
});
