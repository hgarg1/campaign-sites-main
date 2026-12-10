/**
 * @jest-environment node
 */

const db = {
  organizationMember: { findMany: jest.fn(), findFirst: jest.fn() },
  organization: { findUnique: jest.fn() },
  website: { findUnique: jest.fn(async () => ({ name: 'Jordan for Senate' })) },
  releaseApproval: { findUnique: jest.fn(), upsert: jest.fn(), updateMany: jest.fn() },
  siteRelease: { updateMany: jest.fn(async () => ({ count: 1 })) },
  $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/system-policy', () => ({ checkSystemPolicy: jest.fn(async () => ({ allowed: true })) }));
jest.mock('@/lib/org-policy', () => ({ checkOrgPolicy: jest.fn(async () => ({ allowed: true })) }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@/lib/email-service', () => ({ emailService: { send: jest.fn() } }));
jest.mock('@/lib/build-notifications', () => ({ ensureNotificationTemplate: jest.fn(), platformDomain: () => 'campaign-sites.com' }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn() }));
jest.mock('workflow/api', () => ({ resumeHook: jest.fn() }));

import { NextRequest } from 'next/server';
import { resumeHook } from 'workflow/api';
import { checkOrgPolicy } from '@/lib/org-policy';
import { createNotification } from '@/lib/notifications';
import { emailService } from '@/lib/email-service';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import {
  approversFor,
  expireApproval,
  publishWhenApproved,
  recordDecision,
  remindApprovers,
  requestApproval,
} from '@/lib/release-approvals';
import { POST } from '@/app/api/tenant/[orgId]/websites/[websiteId]/releases/[releaseId]/approve/route';

const member = (userId: string, role: string, customRole: unknown = null) => ({
  userId,
  role,
  customRole,
  user: { email: `${userId}@example.com`, notificationSettings: null },
});
const MEMBERS = [
  member('owner', 'OWNER'),
  member('admin', 'ADMIN'),
  member('writer', 'MEMBER'),
  member('reviewer', 'MEMBER', { permissions: [{ resource: 'websites', actions: ['read', 'approve'] }] }),
];
const PENDING = {
  id: 'ap1',
  releaseId: 'rel_1',
  websiteId: 'w1',
  organizationId: 'o1',
  runId: 'run_1',
  token: 'release-approval:rel_1:run_1',
  status: 'PENDING',
  expiresAt: new Date('2026-12-12T00:00:00Z'),
  decidedBy: null,
  note: null,
};
const NOW = new Date('2026-12-06T00:00:00Z');

beforeEach(() => {
  jest.clearAllMocks();
  db.organizationMember.findMany.mockResolvedValue(MEMBERS);
  db.organizationMember.findFirst.mockImplementation(async ({ where }: { where: { userId: string } }) => MEMBERS.find((m) => m.userId === where.userId) ?? null);
  db.releaseApproval.findUnique.mockResolvedValue(PENDING);
  db.releaseApproval.updateMany.mockResolvedValue({ count: 1 });
  (checkOrgPolicy as jest.Mock).mockResolvedValue({ allowed: true });
});

describe('approvers (PW-209)', () => {
  it('are the members whose role grants websites:approve: owners, admins and custom roles, not plain members', async () => {
    expect((await approversFor('o1')).map((a) => a.userId)).toEqual(['owner', 'admin', 'reviewer']);
  });

  it('are nobody when a policy denies approving', async () => {
    (checkOrgPolicy as jest.Mock).mockResolvedValue({ allowed: false });
    expect(await approversFor('o1')).toEqual([]);
  });

  it('publish approved releases on their own unless the org turned it off', async () => {
    db.organization.findUnique.mockResolvedValueOnce({ branding: {} });
    expect(await publishWhenApproved('o1')).toBe(true);
    db.organization.findUnique.mockResolvedValueOnce({ branding: { autoPublishOnApproval: false } });
    expect(await publishWhenApproved('o1')).toBe(false);
  });
});

describe('requestApproval (PW-209)', () => {
  const input = { websiteId: 'w1', organizationId: 'o1', releaseId: 'rel_1', runId: 'run_2', requestedBy: 'writer', now: NOW };

  it('opens a request that expires in 7 days and notifies the approvers in the app and by email', async () => {
    db.releaseApproval.findUnique.mockResolvedValue(null);
    const r = await requestApproval(input);
    expect(r).toEqual({ token: 'release-approval:rel_1:run_2', expiresAt: '2026-12-13T00:00:00.000Z', approvers: 3 });
    expect(db.releaseApproval.upsert.mock.calls[0][0].create).toMatchObject({ releaseId: 'rel_1', runId: 'run_2', status: 'PENDING', requestedBy: 'writer' });
    // A rebuild asking again for a release rejected earlier puts it back in play.
    expect(db.siteRelease.updateMany).toHaveBeenCalledWith({ where: { id: 'rel_1', status: 'REJECTED' }, data: { status: 'READY' } });
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({
      type: 'WEBSITE_APPROVAL_REQUESTED',
      recipientIds: ['owner', 'admin', 'reviewer'],
      orgId: 'o1',
    });
    expect(emailService.send).toHaveBeenCalledTimes(3);
  });

  it('finds the same request on a retried step without notifying again', async () => {
    db.releaseApproval.findUnique.mockResolvedValue({ ...PENDING, runId: 'run_2', token: 'release-approval:rel_1:run_2' });
    expect(await requestApproval(input)).toMatchObject({ token: 'release-approval:rel_1:run_2' });
    expect(db.releaseApproval.upsert).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('marks a build\'s request as the build\'s, even when it takes over an old addition request for the same release', async () => {
    db.releaseApproval.findUnique.mockResolvedValue({ ...PENDING, status: 'REJECTED', source: 'ADDITION', additionRequestId: 'add_1', runId: null, token: null });
    await requestApproval(input);
    expect(db.releaseApproval.upsert.mock.calls[0][0].update).toMatchObject({ source: 'RUN', additionRequestId: null, runId: 'run_2', token: 'release-approval:rel_1:run_2' });
  });

  it('leaves an open site-addition request alone: the build only holds the release', async () => {
    db.releaseApproval.findUnique.mockResolvedValue({ ...PENDING, source: 'ADDITION', additionRequestId: 'add_1', runId: null, token: null });
    expect(await requestApproval(input)).toBeNull();
    expect(db.releaseApproval.upsert).not.toHaveBeenCalled();
  });

  it('opens nothing when nobody may approve', async () => {
    db.organizationMember.findMany.mockResolvedValue([member('writer', 'MEMBER')]);
    expect(await requestApproval(input)).toBeNull();
    expect(db.releaseApproval.upsert).not.toHaveBeenCalled();
  });

  it('reminds once', async () => {
    expect(await remindApprovers(input)).toBe(true);
    expect(db.releaseApproval.updateMany).toHaveBeenCalledWith({
      where: { releaseId: 'rel_1', runId: 'run_2', status: 'PENDING', remindedAt: null },
      data: { remindedAt: expect.any(Date) },
    });
    expect((createNotification as jest.Mock).mock.calls[0][0].title).toContain('Reminder');
    db.releaseApproval.updateMany.mockResolvedValue({ count: 0 });
    expect(await remindApprovers(input)).toBe(false);
  });
});

describe('recordDecision (PW-209)', () => {
  const decide = (userId: string, decision: 'approve' | 'reject' = 'approve') =>
    recordDecision({ organizationId: 'o1', websiteId: 'w1', releaseId: 'rel_1', userId, decision, note: ' Looks good ', now: NOW });

  it('lets only approvers decide', async () => {
    expect(await decide('writer')).toMatchObject({ ok: false, status: 403 });
    expect(db.releaseApproval.updateMany).not.toHaveBeenCalled();
    expect(await decide('reviewer')).toEqual({ ok: true, status: 'APPROVED', token: PENDING.token, runId: 'run_1' });
    expect(db.releaseApproval.updateMany).toHaveBeenCalledWith({
      where: { id: 'ap1', status: 'PENDING' },
      data: { status: 'APPROVED', decidedBy: 'reviewer', decidedAt: NOW, note: 'Looks good' },
    });
  });

  it('refuses a request that is decided, expired, from another site, or lost the race', async () => {
    db.releaseApproval.findUnique.mockResolvedValueOnce({ ...PENDING, status: 'REJECTED' });
    expect(await decide('owner')).toMatchObject({ status: 409 });
    db.releaseApproval.findUnique.mockResolvedValueOnce({ ...PENDING, expiresAt: new Date('2026-12-01T00:00:00Z') });
    expect(await decide('owner')).toMatchObject({ status: 410 });
    db.releaseApproval.findUnique.mockResolvedValueOnce({ ...PENDING, websiteId: 'other' });
    expect(await decide('owner')).toMatchObject({ status: 404 });
    db.releaseApproval.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await decide('owner', 'reject')).toMatchObject({ status: 409, error: 'Someone else decided first' });
  });

  it('expires an open request, but a decision that landed first still counts', async () => {
    expect(await expireApproval('rel_1', 'run_1')).toBeNull();
    db.releaseApproval.updateMany.mockResolvedValueOnce({ count: 0 });
    db.releaseApproval.findUnique.mockResolvedValueOnce({ ...PENDING, status: 'APPROVED', decidedBy: 'admin', note: null });
    expect(await expireApproval('rel_1', 'run_1')).toEqual({ decision: 'approve', userId: 'admin', note: null });
  });
});

describe('POST …/releases/:rid/approve (PW-209)', () => {
  const params = { params: { orgId: 'o1', websiteId: 'w1', releaseId: 'rel_1' } };
  const call = (body: unknown) =>
    POST(new NextRequest('http://localhost/api/x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), params);

  beforeEach(() => {
    (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: true, userId: 'admin', website: { id: 'w1' } });
  });

  it('checks the approve permission, records and audits the decision, and resumes the waiting build', async () => {
    const res = await call({ decision: 'reject', note: 'Wrong photo' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'REJECTED' });
    expect((authorizeWebsiteRequest as jest.Mock).mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'approve' });
    expect(writeAuditLog).toHaveBeenCalledWith({
      orgId: 'o1',
      actorUserId: 'admin',
      action: 'website.release.reject',
      extra: { websiteId: 'w1', releaseId: 'rel_1', runId: 'run_1', note: 'Wrong photo' },
    });
    expect(resumeHook).toHaveBeenCalledWith(PENDING.token, { decision: 'reject', userId: 'admin', note: 'Wrong photo' });
  });

  it('refuses a bad decision before touching anything', async () => {
    expect((await call({ decision: 'maybe' })).status).toBe(400);
    expect(db.releaseApproval.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the decision when the build stopped waiting, and says so', async () => {
    (resumeHook as jest.Mock).mockRejectedValueOnce(new Error('Hook not found'));
    const res = await call({ decision: 'approve' });
    expect(res.status).toBe(409);
    expect(db.siteRelease.updateMany).toHaveBeenCalledWith({ where: { websiteId: 'w1', id: 'rel_1' }, data: { approvedBy: 'admin', approvedAt: expect.any(Date) } });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'website.release.approve' }));
  });
});
