import { describe, expect, it } from 'vitest';
import { checkPreviewToken } from '../src/lib/preview-token';

const secret = 'x'.repeat(40);
const id = 'clrelease0000000000000001';
/** Same vector as apps/web/src/__tests__/provisioning/preview-token.test.ts. */
const VECTOR = 'v1.clrelease0000000000000001.4102444800.GbWAuaqgZ238bVLAmYG1XKuUUiaZPY2QwbptIIxhayA';

describe('preview token check (PW-109)', () => {
  it('accepts the web app vector and returns seconds left', () => {
    expect(checkPreviewToken(VECTOR, id, { secret, now: (4102444800 - 100) * 1000 })).toBe(100);
  });

  it('rejects expiry, another release, another secret, tampering and junk', () => {
    const now = (4102444800 - 100) * 1000;
    expect(checkPreviewToken(VECTOR, id, { secret, now: 4102444800 * 1000 })).toBeNull();
    expect(checkPreviewToken(VECTOR, 'clrelease0000000000000002', { secret, now })).toBeNull();
    expect(checkPreviewToken(VECTOR, id, { secret: 'y'.repeat(40), now })).toBeNull();
    expect(checkPreviewToken(VECTOR.replace('4102444800', '4102444801'), id, { secret, now })).toBeNull();
    expect(checkPreviewToken(undefined, id, { secret, now })).toBeNull();
    expect(checkPreviewToken('v1.x', id, { secret, now })).toBeNull();
    expect(checkPreviewToken(VECTOR, id, { secret: 'short', now })).toBeNull();
  });
});
