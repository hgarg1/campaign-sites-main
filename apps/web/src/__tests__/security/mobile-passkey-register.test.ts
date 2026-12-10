/**
 * @jest-environment node
 *
 * MOB-15: adding a passkey from the app. Only an app session may; after the
 * first 10 minutes of a sign-in only with the password, checked before the
 * phone makes anything; the passkey goes to the person who asked for the
 * challenge, and a sign-in challenge (or another person's) is never accepted.
 */
import { NextRequest } from 'next/server';

const db = {
  user: { findUnique: jest.fn() },
  passkeyCredential: { create: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/request-session', () => ({ getRequestSession: jest.fn(), readSessionToken: async () => 'tok' }));
let mockIssued: number | null = null;
jest.mock('@/lib/session-auth', () => ({ ...jest.requireActual('@/lib/session-auth'), sessionIssuedAt: () => mockIssued }));
jest.mock('@/lib/mobile-app-links', () => ({ androidPasskeyOrigins: () => ['android:apk-key-hash:abc'] }));
jest.mock('@/lib/auth-throttle', () => ({ clientIp: () => '203.0.113.9' }));
jest.mock('@/lib/password-sign-in', () => ({ checkPasswordSignIn: jest.fn() }));
const mockHoldsAdmin = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({ holdsMobileAdmin: (...a: unknown[]) => mockHoldsAdmin(...a) }));
jest.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: jest.fn(async (o: Record<string, unknown>) => ({ challenge: 'chal-1', rp: { id: o.rpID, name: o.rpName }, authenticatorSelection: o.authenticatorSelection })),
  verifyRegistrationResponse: jest.fn(),
}));

import { GET, POST } from '@/app/api/mobile/passkey/register/route';
import { getRequestSession } from '@/lib/request-session';
import { encodeChallengeToken } from '@/lib/passkey-sign-in';
import { verifyRegistrationResponse } from '@simplewebauthn/server';
import { checkPasswordSignIn } from '@/lib/password-sign-in';

const session = getRequestSession as jest.Mock;
const verify = verifyRegistrationResponse as jest.Mock;
const password = checkPasswordSignIn as jest.Mock;
function signedIn(value: Record<string, unknown>, issuedAt: number) {
  session.mockResolvedValue(value);
  mockIssued = issuedAt;
}
const now = Date.now();
const opts = (extra: Record<string, unknown> = {}) => req('POST', { step: 'options', ...extra });
const tokenFrom = async () => (await (await POST(opts())).json()).registrationToken as string;
const req = (method: 'GET' | 'POST', body?: unknown) =>
  new NextRequest('http://localhost/api/mobile/passkey/register', {
    method,
    headers: { host: 'campaign-sites.com', 'x-forwarded-proto': 'https', 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const answer = { id: 'cred', rawId: 'cred', type: 'public-key', response: { clientDataJSON: 'c', attestationObject: 'a', transports: ['internal'] } };

beforeEach(() => {
  jest.clearAllMocks();
  mockHoldsAdmin.mockResolvedValue(false);
  signedIn({ userId: 'u1', method: 'password', channel: 'mobile', deviceId: 'd1' }, now - 60_000);
  password.mockResolvedValue({ ok: false, status: 401, error: 'Invalid email or password.' });
  db.user.findUnique.mockResolvedValue({ id: 'u1', email: 'ana@example.com', name: 'Ana', passkeyCredentials: [{ credentialId: Buffer.from('old'), transports: [] }] });
  db.passkeyCredential.create.mockResolvedValue({ id: 'pk1', deviceName: 'CampaignSites app', createdAt: new Date() });
  verify.mockResolvedValue({ verified: true, registrationInfo: { credential: { id: 'Y3JlZA', publicKey: new Uint8Array([1, 2]), counter: 0 } } });
});

describe('MOB-15 adding a passkey from the app', () => {
  it('is refused for an account with mobile admin access, even fresh: it adds passkeys on the web (MOB-28)', async () => {
    mockHoldsAdmin.mockResolvedValue(true);
    signedIn({ userId: 'u1', method: 'passkey', channel: 'mobile', deviceId: 'd1' }, now);
    const res = await POST(opts());
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('add_on_web');
    expect(mockHoldsAdmin).toHaveBeenCalledWith('u1');
    const token = encodeChallengeToken('mobile-register|u1|chal');
    expect((await POST(req('POST', { step: 'verify', registrationToken: token, response: answer }))).status).toBe(403);
    expect(verify).not.toHaveBeenCalled();
    expect(db.passkeyCredential.create).not.toHaveBeenCalled();
  });

  it('is for app sessions only', async () => {
    signedIn({ userId: 'u1', method: 'password', channel: 'web', deviceId: null }, now);
    expect((await GET(req('GET'))).status).toBe(401);
    expect((await POST(opts())).status).toBe(401);
    expect((await POST(req('POST', { step: 'verify', registrationToken: 'x', response: answer }))).status).toBe(401);
    session.mockResolvedValue(null);
    expect((await POST(opts())).status).toBe(401);
    expect(db.passkeyCredential.create).not.toHaveBeenCalled();
  });

  it('asks for a discoverable passkey that verifies the person, on the web domain, excluding ones they have', async () => {
    expect(await (await GET(req('GET'))).json()).toEqual({ needsPassword: false });
    const res = await POST(opts());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.options.rp).toEqual({ id: 'campaign-sites.com', name: 'CampaignSites' });
    expect(body.options.authenticatorSelection).toEqual({ residentKey: 'required', userVerification: 'required' });
    expect(typeof body.registrationToken).toBe('string');
    const { generateRegistrationOptions } = jest.requireMock('@simplewebauthn/server');
    expect(generateRegistrationOptions.mock.calls[0][0].excludeCredentials).toEqual([{ id: Buffer.from('old').toString('base64url') }]);
    expect(password).not.toHaveBeenCalled();
  });

  it('after the first 10 minutes, wants the password before giving any options, without signing the app out', async () => {
    signedIn({ userId: 'u1', method: 'password', channel: 'mobile', deviceId: 'd1' }, now - 11 * 60_000);
    expect(await (await GET(req('GET'))).json()).toEqual({ needsPassword: true });

    const refused = await POST(opts({ password: 'wrong' }));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'password_required' });
    expect(password).toHaveBeenCalledWith({ email: 'ana@example.com', password: 'wrong', ip: '203.0.113.9', passkeySetup: 'refuse' });
    const { generateRegistrationOptions } = jest.requireMock('@simplewebauthn/server');
    expect(generateRegistrationOptions).not.toHaveBeenCalled();

    password.mockResolvedValueOnce({ ok: false, status: 429, error: 'Too many attempts. Try again in 15 minutes.', code: 'throttled' });
    expect((await POST(opts({ password: 'again' }))).status).toBe(429);

    password.mockResolvedValueOnce({ ok: true, user: { id: 'u1' } });
    expect((await POST(opts({ password: 'right' }))).status).toBe(200);
  });

  it('saves the passkey to the person who asked, checked against the web origin and the app’s', async () => {
    const registrationToken = await tokenFrom();
    const res = await POST(req('POST', { step: 'verify', registrationToken, response: answer }));
    expect(res.status).toBe(200);
    expect(verify.mock.calls[0][0]).toMatchObject({
      expectedChallenge: 'chal-1',
      expectedRPID: 'campaign-sites.com',
      expectedOrigin: ['https://campaign-sites.com', 'android:apk-key-hash:abc'],
      requireUserVerification: true,
    });
    expect(db.passkeyCredential.create.mock.calls[0][0].data).toMatchObject({ userId: 'u1', deviceName: 'CampaignSites app', transports: ['internal'] });
  });

  it('refuses another person’s token, a sign-in challenge, a forged one, and a passkey that does not verify', async () => {
    const registrationToken = await tokenFrom();
    const verifyWith = (t: string) => POST(req('POST', { step: 'verify', registrationToken: t, response: answer }));
    signedIn({ userId: 'u2', method: 'password', channel: 'mobile', deviceId: 'd2' }, now);
    expect((await verifyWith(registrationToken)).status).toBe(400);
    signedIn({ userId: 'u1', method: 'password', channel: 'mobile', deviceId: 'd1' }, now);
    expect((await verifyWith(encodeChallengeToken('chal-1'))).status).toBe(400);
    expect((await verifyWith(`${registrationToken}x`)).status).toBe(400);
    verify.mockResolvedValueOnce({ verified: false });
    expect((await verifyWith(registrationToken)).status).toBe(400);
    expect(db.passkeyCredential.create).not.toHaveBeenCalled();
  });
});
