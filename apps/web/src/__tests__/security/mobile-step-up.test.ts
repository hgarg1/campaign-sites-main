/**
 * @jest-environment node
 *
 * MOB-28: step-up for the admin workspace (lib/mobile-step-up). A challenge
 * for the person's own passkeys, for one action on one target, that only this
 * device may answer, once; the answer must verify the person and be theirs; it
 * opens that one action on that target, once, within 2 minutes, recorded
 * server-side. Sign-in and step-up share one WebAuthn check, and only sign-in
 * stamps the last sign-in.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) },
}));
jest.mock('react', () => ({ ...jest.requireActual('react'), cache: <T,>(fn: T) => fn }));
const mockDevice = { updateMany: jest.fn() };
const mockCredential = { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() };
jest.mock('@/lib/database', () => ({ prisma: { mobileDevice: mockDevice, passkeyCredential: mockCredential } }));
const mockAudit = jest.fn();
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => mockAudit(...a) }));
const mockLastLogin = jest.fn();
jest.mock('@/lib/last-login', () => ({ recordLastLogin: (...a: unknown[]) => mockLastLogin(...a) }));
const mockVerify = jest.fn();
jest.mock('@simplewebauthn/server', () => ({
  generateAuthenticationOptions: jest.fn(async (o: object) => ({ ...o, challenge: 'chal-123' })),
  verifyAuthenticationResponse: (...a: unknown[]) => mockVerify(...a),
}));

import { confirmStepUp, createStepUpChallenge, requireStepUp, STEP_UP_WINDOW_MS } from '@/lib/mobile-step-up';
import { encodeChallengeToken, verifyPasskeySignIn } from '@/lib/passkey-sign-in';

const who = { userId: 'u1', deviceId: 'd1' };
const what = { action: 'suspend_user' as const, target: 'u9' };
const rp = { rpID: 'campaign-sites.com', origins: ['https://campaign-sites.com'] };
const NOW = new Date('2026-12-10T12:00:00Z');
const token = (body: string, at = NOW) => encodeChallengeToken(body, at.getTime());
const good = token('mobile-step-up:u1:d1:suspend_user:u9:chal-123');
const answer = { rawId: 'cred', id: 'cred', response: {}, type: 'public-key' };
const stored = (userId = 'u1') => ({
  id: 'pk1',
  credentialId: Buffer.from('cred'),
  publicKey: Buffer.from('key'),
  counter: 0,
  transports: [],
  revokedAt: null,
  user: { id: userId, name: null, email: 'a@b.c', role: 'USER', requirePasskey: false, deletedAt: null, suspendedAt: null },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockDevice.updateMany.mockResolvedValue({ count: 1 });
  mockCredential.findUnique.mockResolvedValue(stored());
  mockVerify.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 1 } });
});

describe('the challenge', () => {
  it('names only the person’s own live passkeys and requires user verification', async () => {
    mockCredential.findMany.mockResolvedValue([{ credentialId: Buffer.from('cred'), transports: ['internal'] }]);
    const challenge = await createStepUpChallenge(who, what, rp.rpID);
    expect(mockCredential.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', revokedAt: null } }));
    expect(challenge?.options).toMatchObject({ userVerification: 'required', allowCredentials: [{ id: Buffer.from('cred').toString('base64url') }] });
  });

  it('is the one this device may answer next', async () => {
    mockCredential.findMany.mockResolvedValue([{ credentialId: Buffer.from('cred'), transports: [] }]);
    await createStepUpChallenge(who, what, rp.rpID);
    expect(mockDevice.updateMany).toHaveBeenCalledWith({
      where: { id: 'd1', userId: 'u1', revokedAt: null },
      data: { stepUpChallenge: 'chal-123' },
    });
  });

  it('is none for an account without a passkey, or a device signed out', async () => {
    mockCredential.findMany.mockResolvedValue([]);
    expect(await createStepUpChallenge(who, what, rp.rpID)).toBeNull();
    mockCredential.findMany.mockResolvedValue([{ credentialId: Buffer.from('cred'), transports: [] }]);
    mockDevice.updateMany.mockResolvedValue({ count: 0 });
    expect(await createStepUpChallenge(who, what, rp.rpID)).toBeNull();
  });
});

describe('confirming', () => {
  it('opens that one action on that target for 2 minutes, recorded on the device, and audits it', async () => {
    const outcome = await confirmStepUp(who, { challengeToken: good, response: answer }, rp, NOW);
    expect(STEP_UP_WINDOW_MS).toBe(2 * 60_000);
    expect(outcome).toEqual({ ok: true, until: new Date(NOW.getTime() + STEP_UP_WINDOW_MS), ...what });
    expect(mockDevice.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'd1', userId: 'u1', revokedAt: null },
      data: { stepUpGrant: 'suspend_user:u9', stepUpAt: NOW },
    });
    expect(mockVerify).toHaveBeenCalledWith(expect.objectContaining({ expectedChallenge: 'chal-123', requireUserVerification: true }));
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'MOBILE_ADMIN_STEP_UP',
        status: 'success',
        changes: { channel: 'mobile', deviceId: 'd1', stepUpAction: 'suspend_user', stepUpTarget: 'u9' },
      }),
    );
    expect(mockLastLogin).not.toHaveBeenCalled();
  });

  it('consumes the challenge before checking the passkey (single use, no race)', async () => {
    await confirmStepUp(who, { challengeToken: good, response: answer }, rp, NOW);
    expect(mockDevice.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'd1', userId: 'u1', revokedAt: null, stepUpChallenge: 'chal-123' },
      data: { stepUpChallenge: null },
    });
    expect(mockDevice.updateMany.mock.invocationCallOrder[0]).toBeLessThan(mockVerify.mock.invocationCallOrder[0]);
  });

  it.each([
    ['a replayed answer (the challenge was used)', () => mockDevice.updateMany.mockResolvedValueOnce({ count: 0 }), good, 400],
    ['a sign-in challenge', () => undefined, token('chal-123'), 400],
    ['another device’s challenge', () => undefined, token('mobile-step-up:u1:d2:suspend_user:u9:chal-123'), 400],
    ['another person’s challenge', () => undefined, token('mobile-step-up:u2:d1:suspend_user:u9:chal-123'), 400],
    ['an action that needs no step-up', () => undefined, token('mobile-step-up:u1:d1:read_users:u9:chal-123'), 400],
    ['an expired challenge', () => undefined, token('mobile-step-up:u1:d1:suspend_user:u9:chal-123', new Date(NOW.getTime() - 301_000)), 400],
    ['a forged token', () => undefined, 'bm90IGEgdG9rZW4', 400],
    ['an answer that fails', () => mockVerify.mockResolvedValueOnce({ verified: false }), good, 403],
    ['another account’s passkey', () => mockCredential.findUnique.mockResolvedValueOnce(stored('u2')), good, 403],
  ])('refuses %s, and opens nothing', async (_, arrange, challengeToken, status) => {
    arrange();
    const outcome = await confirmStepUp(who, { challengeToken, response: answer }, rp, NOW);
    expect(outcome).toMatchObject({ ok: false, status });
    expect(mockDevice.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ stepUpAt: NOW }) }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ status: 'failure' }));
  });
});

describe('requireStepUp', () => {
  it('consumes the confirmation of exactly this action on this target, within 2 minutes', async () => {
    mockDevice.updateMany.mockResolvedValue({ count: 1 });
    expect(await requireStepUp(who, what, NOW)).toBeNull();
    expect(mockDevice.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'd1',
        userId: 'u1',
        revokedAt: null,
        stepUpGrant: 'suspend_user:u9',
        stepUpAt: { gte: new Date(NOW.getTime() - STEP_UP_WINDOW_MS), lte: NOW },
      },
      data: { stepUpGrant: null },
    });
  });

  it('refuses when there is none (never confirmed, used, too old, another action or target, a signed-out device)', async () => {
    mockDevice.updateMany.mockResolvedValue({ count: 0 });
    const refusal = (await requireStepUp(who, what, NOW)) as unknown as { status: number; body: { code: string } };
    expect(refusal).toMatchObject({ status: 403, body: { code: 'step_up_required' } });
  });
});

describe('sign-in shares the check', () => {
  it('and still stamps the last sign-in', async () => {
    const result = await verifyPasskeySignIn({ response: answer as never, challengeToken: encodeChallengeToken('chal-123'), ...rp, requireUserVerification: true });
    expect(result.ok).toBe(true);
    expect(mockLastLogin).toHaveBeenCalledWith('u1');
  });
});
