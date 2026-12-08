import type { MobileSession } from '@campaignsites/api-types';
import { readStored, toStored } from '@/lib/session-store';

const session: MobileSession = {
  token: 'signed.token',
  expiresAt: '2026-12-15T10:00:00.000Z',
  device: { id: 'dev1', platform: 'ios', name: 'Phone' },
  user: { id: 'u1', name: 'Ana Diaz', email: 'ana@example.com', role: 'USER' },
  signedInWith: 'passkey',
  requiresPasswordChange: false,
  passwordExpired: false,
};
const now = Date.parse('2026-12-08T10:00:00.000Z');

describe('the stored session', () => {
  it('keeps what the app needs, and reads it back', () => {
    const stored = toStored(session);
    expect(stored).toEqual({ token: 'signed.token', expiresAt: session.expiresAt, deviceId: 'dev1', user: session.user, signedInWith: 'passkey' });
    expect(readStored(JSON.stringify(stored), now)).toEqual(stored);
  });

  it('is dropped once it has expired', () => {
    expect(readStored(JSON.stringify(toStored(session)), Date.parse(session.expiresAt))).toBeNull();
  });

  it.each([
    ['nothing', null],
    ['not JSON', '{oops'],
    ['no token', JSON.stringify({ ...toStored(session), token: '' })],
    ['no device', JSON.stringify({ ...toStored(session), deviceId: undefined })],
    ['an unknown sign-in method', JSON.stringify({ ...toStored(session), signedInWith: 'magic' })],
    ['a bad expiry', JSON.stringify({ ...toStored(session), expiresAt: 'soon' })],
    ['no user', JSON.stringify({ ...toStored(session), user: null })],
  ])('is not trusted when it is %s', (_label, raw) => {
    expect(readStored(raw, now)).toBeNull();
  });
});
