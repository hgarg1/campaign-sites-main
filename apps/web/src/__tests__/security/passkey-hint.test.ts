/**
 * @jest-environment node
 *
 * The sign-in page's passkey hint (lib/passkey-device, /api/auth/passkey/hint).
 *
 * The hint must never tell a stranger anything: a browser that has not used a
 * passkey for an email always hears no, whether or not the email has an account
 * or a passkey. Only the device that used one, still looking like the same
 * kind of device, hears yes, and only while the account keeps a passkey.
 */
import { NextRequest } from 'next/server';

const db = {
  user: { findFirst: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));

import { deviceKnowsPasskey, emailKey, PASSKEY_DEVICE_COOKIE, rememberPasskeyDevice } from '@/lib/passkey-device';
import { POST as hint } from '@/app/api/auth/passkey/hint/route';
import { looksLikeCompleteEmail } from '@/lib/email-shape';

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_WIN_NEWER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const headers = (ua: string) => new Headers({ 'user-agent': ua });

function hintRequest(email: string, ua: string, cookie?: string): NextRequest {
  return new NextRequest('http://localhost/api/auth/passkey/hint', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': ua, ...(cookie ? { cookie: `${PASSKEY_DEVICE_COOKIE}=${cookie}` } : {}) },
    body: JSON.stringify({ email }),
  });
}

beforeEach(() => {
  db.user.findFirst.mockReset();
  db.user.findFirst.mockResolvedValue({ _count: { passkeyCredentials: 1 } });
});

describe('when the sign-in page asks', () => {
  it('asks once an address is complete, whatever letters it has', () => {
    // The first version dropped its backslashes and refused every address with an "s" in it.
    for (const ok of ['sam.harris@example.com', 'jo@campaign-sites.com', ' pat@x.us ']) expect(looksLikeCompleteEmail(ok)).toBe(true);
    for (const no of ['sam', 'sam@', 'sam@example', 'sam@example.c', 'sam @example.com', 'a@b@c.com']) expect(looksLikeCompleteEmail(no)).toBe(false);
  });
});

describe('the device cookie', () => {
  it('remembers an email on the device that used the passkey, case and spaces aside', () => {
    const token = rememberPasskeyDevice(null, 'Ada@Example.org', headers(CHROME_WIN));
    expect(deviceKnowsPasskey(token, ' ada@example.org ', headers(CHROME_WIN))).toBe(true);
    // A browser update is the same device.
    expect(deviceKnowsPasskey(token, 'ada@example.org', headers(CHROME_WIN_NEWER))).toBe(true);
  });

  it('does not vouch for another email, another kind of device, or a forged cookie', () => {
    const token = rememberPasskeyDevice(null, 'ada@example.org', headers(CHROME_WIN));
    expect(deviceKnowsPasskey(token, 'bob@example.org', headers(CHROME_WIN))).toBe(false);
    expect(deviceKnowsPasskey(token, 'ada@example.org', headers(SAFARI_IPHONE))).toBe(false);
    const [body] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ e: [emailKey('bob@example.org')], t: JSON.parse(Buffer.from(body, 'base64url').toString()).t, iat: Math.floor(Date.now() / 1000) })).toString('base64url');
    expect(deviceKnowsPasskey(`${forged}.${token.split('.')[1]}`, 'bob@example.org', headers(CHROME_WIN))).toBe(false);
    expect(deviceKnowsPasskey('garbage', 'ada@example.org', headers(CHROME_WIN))).toBe(false);
  });

  it('never holds the email itself', () => {
    const token = rememberPasskeyDevice(null, 'ada@example.org', headers(CHROME_WIN));
    expect(Buffer.from(token.split('.')[0], 'base64url').toString()).not.toContain('ada');
  });

  it('keeps several accounts on a shared device, the newest first, five at most', () => {
    let token: string | null = null;
    for (let i = 0; i < 7; i++) token = rememberPasskeyDevice(token, `user${i}@example.org`, headers(CHROME_WIN));
    expect(deviceKnowsPasskey(token, 'user6@example.org', headers(CHROME_WIN))).toBe(true);
    expect(deviceKnowsPasskey(token, 'user2@example.org', headers(CHROME_WIN))).toBe(true);
    expect(deviceKnowsPasskey(token, 'user1@example.org', headers(CHROME_WIN))).toBe(false);
  });

  it('expires after half a year', () => {
    const now = Date.now();
    const token = rememberPasskeyDevice(null, 'ada@example.org', headers(CHROME_WIN));
    const spy = jest.spyOn(Date, 'now').mockReturnValue(now + 181 * 24 * 3600 * 1000);
    expect(deviceKnowsPasskey(token, 'ada@example.org', headers(CHROME_WIN))).toBe(false);
    spy.mockRestore();
  });
});

describe('POST /api/auth/passkey/hint', () => {
  it('says yes on the device that used a passkey for this email, while the account has one', async () => {
    const cookie = rememberPasskeyDevice(null, 'ada@example.org', headers(CHROME_WIN));
    const res = await hint(hintRequest('ada@example.org', CHROME_WIN, cookie));
    expect(await res.json()).toEqual({ hint: true });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('says no once the account has no passkey left', async () => {
    db.user.findFirst.mockResolvedValue({ _count: { passkeyCredentials: 0 } });
    const cookie = rememberPasskeyDevice(null, 'ada@example.org', headers(CHROME_WIN));
    expect(await (await hint(hintRequest('ada@example.org', CHROME_WIN, cookie))).json()).toEqual({ hint: false });
  });

  it('tells a stranger nothing, and does not even look the email up', async () => {
    expect(await (await hint(hintRequest('ada@example.org', CHROME_WIN))).json()).toEqual({ hint: false });
    const other = rememberPasskeyDevice(null, 'bob@example.org', headers(CHROME_WIN));
    expect(await (await hint(hintRequest('ada@example.org', CHROME_WIN, other))).json()).toEqual({ hint: false });
    const ada = rememberPasskeyDevice(null, 'ada@example.org', headers(CHROME_WIN));
    expect(await (await hint(hintRequest('ada@example.org', SAFARI_IPHONE, ada))).json()).toEqual({ hint: false });
    expect(db.user.findFirst).not.toHaveBeenCalled();
  });

  it('answers no to a body without an email', async () => {
    const res = await hint(new NextRequest('http://localhost/api/auth/passkey/hint', { method: 'POST', body: 'nope' }));
    expect(await res.json()).toEqual({ hint: false });
  });
});
