/**
 * @jest-environment node
 *
 * PW-316: the invite routes. The flows over real rows (hash-only storage,
 * resend retiring a link, races, cross-org isolation) are sim scenarios:
 * `sim/scenarios-invites.ts`. These cover what the routes add: sessions,
 * password rules, cookies, status codes, and that no token leaves the admin API.
 */
import { NextRequest } from 'next/server';

jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/database', () => ({ prisma: { user: { findUnique: jest.fn() } } }));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: jest.fn(),
  verifyOrgAdmin: jest.fn(),
  verifyOrgMember: jest.fn(),
  enforceSystemPolicy: jest.fn(async () => null),
  writeAuditLog: jest.fn(async () => undefined),
}));
jest.mock('@/lib/password-hash', () => ({ hashPassword: jest.fn(async () => 'hashed') }));
jest.mock('@/lib/org-invites', () => ({
  ...jest.requireActual('@/lib/org-invites'),
  findInviteByToken: jest.fn(),
  acceptInvite: jest.fn(),
  signUpWithInvite: jest.fn(),
  resendOrgInvite: jest.fn(),
  revokeOrgInvite: jest.fn(),
  createOrgInvite: jest.fn(),
}));

import { getAuthUserId, verifyOrgAdmin, verifyOrgMember } from '@/app/api/tenant/auth-utils';
import { acceptInvite, createOrgInvite, findInviteByToken, resendOrgInvite, revokeOrgInvite, signUpWithInvite } from '@/lib/org-invites';
import { POST as signup } from '@/app/api/invites/[token]/signup/route';
import { POST as accept } from '@/app/api/invites/[token]/accept/route';
import { POST as createInvite } from '@/app/api/tenant/[orgId]/invites/route';
import { POST as resend } from '@/app/api/tenant/[orgId]/invites/[inviteId]/resend/route';
import { DELETE as revoke } from '@/app/api/tenant/[orgId]/invites/[inviteId]/route';
import { safeNext } from '@/lib/safe-next';

const TOKEN = 'a'.repeat(43);
const INVITE = { id: 'i1', organizationId: 'o1', email: 'new@example.org', role: 'MEMBER', token: 'sha256-of-the-token', status: 'PENDING', createdAt: new Date(), expiresAt: new Date(), invitedByUserId: 'u1' };
const req = (body: unknown) => new NextRequest('https://campaign-sites.com/api/x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const STRONG = 'Correct-Horse-9-Battery!';

beforeEach(() => {
  jest.clearAllMocks();
  (findInviteByToken as jest.Mock).mockResolvedValue({ ok: true, invite: { ...INVITE, organization: { name: 'Rivera for Senate' } } });
});

describe('POST /api/invites/{token}/signup', () => {
  it('creates the account, joins and signs in with an httpOnly session', async () => {
    (signUpWithInvite as jest.Mock).mockResolvedValue({ ok: true, userId: 'u9', organizationId: 'o1' });
    const res = await signup(req({ name: 'New Person', password: STRONG, confirmPassword: STRONG }), { params: { token: TOKEN } });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ organizationId: 'o1' });
    expect(signUpWithInvite).toHaveBeenCalledWith(TOKEN, { name: 'New Person', passwordHash: 'hashed' });
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/campaignsites_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
  });

  it('refuses a weak or mismatched password and a missing name before touching the invite', async () => {
    expect((await signup(req({ name: 'X', password: 'short', confirmPassword: 'short' }), { params: { token: TOKEN } })).status).toBe(400);
    expect((await signup(req({ name: 'X', password: STRONG, confirmPassword: `${STRONG}x` }), { params: { token: TOKEN } })).status).toBe(400);
    expect((await signup(req({ name: '  ', password: STRONG, confirmPassword: STRONG }), { params: { token: TOKEN } })).status).toBe(400);
    expect(findInviteByToken).not.toHaveBeenCalled();
    expect(signUpWithInvite).not.toHaveBeenCalled();
  });

  it('a dead link or an existing account gets its own status and no session', async () => {
    (findInviteByToken as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'expired' });
    const expired = await signup(req({ name: 'X', password: STRONG, confirmPassword: STRONG }), { params: { token: TOKEN } });
    expect(expired.status).toBe(410);
    expect(expired.headers.get('set-cookie')).toBeNull();
    (signUpWithInvite as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'has_account' });
    expect((await signup(req({ name: 'X', password: STRONG, confirmPassword: STRONG }), { params: { token: TOKEN } })).status).toBe(409);
  });
});

describe('POST /api/invites/{token}/accept', () => {
  it('needs a session, and refuses an account with another email', async () => {
    (getAuthUserId as jest.Mock).mockResolvedValueOnce(null);
    expect((await accept(req({}), { params: { token: TOKEN } })).status).toBe(401);
    (getAuthUserId as jest.Mock).mockResolvedValueOnce('u2');
    (acceptInvite as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'wrong_account' });
    expect((await accept(req({}), { params: { token: TOKEN } })).status).toBe(403);
    (getAuthUserId as jest.Mock).mockResolvedValueOnce('u3');
    (acceptInvite as jest.Mock).mockResolvedValueOnce({ ok: true, organizationId: 'o1' });
    const ok = await accept(req({}), { params: { token: TOKEN } });
    expect(ok.status).toBe(200);
    expect(acceptInvite).toHaveBeenLastCalledWith(TOKEN, 'u3');
  });
});

describe('the admin invite routes', () => {
  beforeEach(() => {
    (getAuthUserId as jest.Mock).mockResolvedValue('admin-1');
    (verifyOrgAdmin as jest.Mock).mockResolvedValue({ role: 'ADMIN' });
    (verifyOrgMember as jest.Mock).mockResolvedValue({ role: 'OWNER' });
  });

  it('never return the stored token; the new link comes back once, to the inviter', async () => {
    (createOrgInvite as jest.Mock).mockResolvedValue({ invite: INVITE, added: false, emailed: true, link: `https://campaign-sites.com/invite/${TOKEN}` });
    const created = await (await createInvite(req({ email: 'new@example.org' }), { params: { orgId: 'o1' } })).json();
    expect(created).not.toHaveProperty('token');
    expect(created).toMatchObject({ emailed: true, link: `https://campaign-sites.com/invite/${TOKEN}` });

    (resendOrgInvite as jest.Mock).mockResolvedValue({ invite: INVITE, emailed: true });
    const resent = await (await resend(req({}), { params: { orgId: 'o1', inviteId: 'i1' } })).json();
    expect(resent).not.toHaveProperty('token');
    expect(resent).not.toHaveProperty('link');
  });

  it('resend and revoke act only on the org in the URL, and 404 otherwise', async () => {
    (resendOrgInvite as jest.Mock).mockResolvedValue(null);
    (revokeOrgInvite as jest.Mock).mockResolvedValue(null);
    expect((await resend(req({}), { params: { orgId: 'o1', inviteId: 'someone-elses' } })).status).toBe(404);
    expect((await revoke(req({}), { params: { orgId: 'o1', inviteId: 'someone-elses' } })).status).toBe(404);
    expect(resendOrgInvite).toHaveBeenCalledWith('o1', 'someone-elses');
    expect(revokeOrgInvite).toHaveBeenCalledWith('o1', 'someone-elses');
  });
});

describe('safeNext (login redirect)', () => {
  it.each([
    ['?next=%2Finvite%2Fabc', '/invite/abc'],
    ['?next=https%3A%2F%2Fevil.example', null],
    ['?next=%2F%2Fevil.example', null],
    ['?next=%2F%5Cevil.example', null],
    ['?next=%2Finvite%0A', null],
    ['', null],
  ])('%s → %s', (search, expected) => {
    expect(safeNext(search)).toBe(expected);
  });
});
