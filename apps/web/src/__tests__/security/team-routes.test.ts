/**
 * @jest-environment node
 *
 * MOB-16: the team routes the app uses. A failed read is an error, never a
 * made-up owner; an owner is changed or removed only by an owner; roles and
 * emails are checked; an invite obeys the same policy as adding a member.
 */
import { NextRequest, NextResponse } from 'next/server';

const db = {
  organizationMember: { findMany: jest.fn(), findUnique: jest.fn(), count: jest.fn(), update: jest.fn(), delete: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/notifications', () => ({ notifyOrgMembers: jest.fn(async () => undefined) }));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: jest.fn(async () => 'u-admin'),
  verifyOrgMember: jest.fn(),
  verifyOrgAdmin: jest.fn(),
  enforceSystemPolicy: jest.fn(async () => null),
  writeAuditLog: jest.fn(async () => undefined),
}));
jest.mock('@/lib/org-invites', () => ({
  ...jest.requireActual('@/lib/org-invites'),
  createOrgInvite: jest.fn(),
}));

import { enforceSystemPolicy, verifyOrgMember } from '@/app/api/tenant/auth-utils';
import { createOrgInvite } from '@/lib/org-invites';
import { GET as listMembers } from '@/app/api/tenant/[orgId]/members/route';
import { DELETE as removeMember, PATCH as changeRole } from '@/app/api/tenant/[orgId]/members/[memberId]/route';
import { POST as invite } from '@/app/api/tenant/[orgId]/invites/route';

const member = verifyOrgMember as jest.Mock;
const req = (method: string, body?: unknown) =>
  new NextRequest('https://campaign-sites.com/api/x', { method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json' } });
const owner = { id: 'm-owner', organizationId: 'o1', userId: 'u-owner', role: 'OWNER', user: { id: 'u-owner', name: 'Olu', email: 'olu@example.com' } };
const params = (memberId: string) => ({ params: { orgId: 'o1', memberId } });

beforeEach(() => {
  jest.clearAllMocks();
  member.mockResolvedValue({ role: 'ADMIN' });
  db.organizationMember.findUnique.mockResolvedValue(owner);
  db.organizationMember.count.mockResolvedValue(2);
  db.organizationMember.update.mockResolvedValue({ ...owner, role: 'MEMBER' });
});

describe('MOB-16 team routes', () => {
  it('a failed read is a 500, not a stand-in owner', async () => {
    db.organizationMember.findMany.mockRejectedValue(new Error('db down'));
    const res = await listMembers(req('GET'), { params: { orgId: 'o1' } });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toMatch(/OWNER|Current User/);
  });

  it('an admin can neither demote nor remove an owner; an owner can', async () => {
    expect((await changeRole(req('PATCH', { role: 'MEMBER' }), params('m-owner'))).status).toBe(403);
    expect((await removeMember(req('DELETE'), params('m-owner'))).status).toBe(403);
    expect(db.organizationMember.update).not.toHaveBeenCalled();
    expect(db.organizationMember.delete).not.toHaveBeenCalled();

    member.mockResolvedValue({ role: 'OWNER' });
    expect((await changeRole(req('PATCH', { role: 'MEMBER' }), params('m-owner'))).status).toBe(200);
    expect((await removeMember(req('DELETE'), params('m-owner'))).status).toBe(204);
  });

  it('refuses a role that does not exist', async () => {
    member.mockResolvedValue({ role: 'OWNER' });
    expect((await changeRole(req('PATCH', { role: 'SUPERUSER' }), params('m-owner'))).status).toBe(400);
    expect((await invite(req('POST', { email: 'new@example.org', role: 'SUPERUSER' }), { params: { orgId: 'o1' } })).status).toBe(400);
    expect(db.organizationMember.update).not.toHaveBeenCalled();
    expect(createOrgInvite).not.toHaveBeenCalled();
  });

  it('checks the email, tidies it, and obeys the invite policy', async () => {
    expect((await invite(req('POST', { email: 'not an email' }), { params: { orgId: 'o1' } })).status).toBe(400);
    (enforceSystemPolicy as jest.Mock).mockResolvedValueOnce(NextResponse.json({ error: 'Action blocked by system policy' }, { status: 403 }));
    expect((await invite(req('POST', { email: 'new@example.org' }), { params: { orgId: 'o1' } })).status).toBe(403);
    expect(createOrgInvite).not.toHaveBeenCalled();

    (createOrgInvite as jest.Mock).mockResolvedValue({
      invite: { id: 'i1', organizationId: 'o1', email: 'new@example.org', role: 'MEMBER', token: 'secret-hash', status: 'PENDING', createdAt: new Date(), expiresAt: new Date(), invitedByUserId: 'u-admin' },
      added: false,
      emailed: true,
      link: null,
    });
    const res = await invite(req('POST', { email: '  New@Example.org ' }), { params: { orgId: 'o1' } });
    expect(res.status).toBe(201);
    expect((createOrgInvite as jest.Mock).mock.calls[0][0]).toMatchObject({ email: 'new@example.org', role: 'MEMBER' });
    expect(await res.json()).not.toHaveProperty('token');
  });
});
