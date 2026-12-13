/**
 * @jest-environment node
 *
 * ADD-10: a site addition's preview goes live through its organization's
 * approvers. A2 decides who may approve; approving publishes by the D1 rule,
 * and only over the live release the preview was made on; the draft keeps
 * the section; the hourly sweep reminds, expires, and unsticks.
 */

const db = {
  additionRequest: { findFirst: jest.fn(), findMany: jest.fn(async () => []), updateMany: jest.fn() },
  releaseApproval: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(async () => []), updateMany: jest.fn(), upsert: jest.fn() },
  siteRelease: { findFirst: jest.fn(), updateMany: jest.fn() },
  website: { findUnique: jest.fn() },
  user: { findUnique: jest.fn() },
  page: { findFirst: jest.fn(), findMany: jest.fn(async () => []), updateMany: jest.fn(), create: jest.fn() },
  buildJob: { updateMany: jest.fn() },
  organizationMember: { findMany: jest.fn(async () => []) },
  $transaction: jest.fn(),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn(async () => undefined) }));
jest.mock('@/lib/email-service', () => ({ emailService: { send: jest.fn(async () => undefined) } }));
jest.mock('@/lib/build-notifications', () => ({ ensureNotificationTemplate: jest.fn(async () => undefined) }));
jest.mock('@/lib/member-policy', () => ({ checkMemberPermission: jest.fn(async () => true), memberRoleAllows: jest.fn(() => true) }));
jest.mock('@/lib/system-policy', () => ({ checkSystemPolicy: jest.fn(async () => ({ allowed: true })) }));
jest.mock('@/lib/org-policy', () => ({ checkOrgPolicy: jest.fn(async () => ({ allowed: true })) }));
jest.mock('@/lib/go-live-policy', () => ({ autoPublishDecision: jest.fn(async () => ({ allowed: true })) }));
// B14: publishing is refused only on Free; an arranged Enterprise plan unless a test says otherwise.
const mockEntitlements = jest.fn(async () => require('../billing/helpers').fakeEntitlements());
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
jest.mock('@/lib/addition-stale', () => ({ reconcileStale: jest.fn(async () => undefined) }));
jest.mock('@/lib/release-approvals', () => ({
  APPROVAL_EXPIRES_AFTER_MS: 7 * 24 * 3600 * 1000,
  APPROVAL_REMIND_AFTER_MS: 48 * 3600 * 1000,
  approversFor: jest.fn(),
  canApprove: jest.fn(async () => true),
  publishWhenApproved: jest.fn(async () => true),
}));
jest.mock('@campaignsites/provisioning-core', () => ({ publishWebsite: jest.fn(), pathToSlug: jest.requireActual('@campaignsites/provisioning-core').pathToSlug }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ isOrgAccessible: jest.fn(async () => true) }));

import { publishWebsite } from '@campaignsites/provisioning-core';
import { additionApprovers, afterAdditionLive, askForApproval, decideAddition, mayDecide, sweepAdditions, tellWithdrawn } from '@/lib/addition-approval';
import { approversFor, canApprove, publishWhenApproved } from '@/lib/release-approvals';
import { checkSystemPolicy } from '@/lib/system-policy';
import { autoPublishDecision } from '@/lib/go-live-policy';
import { reconcileStale } from '@/lib/addition-stale';
import { createNotification } from '@/lib/notifications';
import { checkMemberPermission } from '@/lib/member-policy';

const ME = { userId: 'u_req', email: 'req@example.org', disabledTypes: [] as string[] };
const OTHER = { userId: 'u_appr', email: 'appr@example.org', disabledTypes: [] as string[] };
const REQUEST = {
  id: 'add_1', websiteId: 'w1', organizationId: 'o1', requestedById: 'u_req', title: 'Schools plan', pageSlug: '', status: 'PREVIEW_READY',
  previewReleaseId: 'rel_p', baseReleaseId: 'rel_live', fit: { kind: 'section', section: { type: 'bio', variant: 'longform', content: {} }, sectionId: 'add-add_1', index: 1, flagged: false },
};
const SITE = { id: 'w1', slug: 'avery', name: 'Avery for Senate', organizationId: 'o1', liveReleaseId: 'rel_live', domains: [] };
const NOW = new Date('2026-12-10T12:00:00Z');

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  db.additionRequest.findFirst.mockResolvedValue(REQUEST);
  db.additionRequest.updateMany.mockResolvedValue({ count: 1 });
  db.releaseApproval.updateMany.mockResolvedValue({ count: 1 });
  db.releaseApproval.findUnique.mockResolvedValue(null);
  db.siteRelease.findFirst.mockResolvedValue({ verification: { ok: true } });
  db.siteRelease.updateMany.mockResolvedValue({ count: 1 });
  db.website.findUnique.mockResolvedValue(SITE);
  db.user.findUnique.mockResolvedValue({ email: 'req@example.org', notificationSettings: null });
  (approversFor as jest.Mock).mockResolvedValue([ME, OTHER]);
  (canApprove as jest.Mock).mockResolvedValue(true);
  (publishWhenApproved as jest.Mock).mockResolvedValue(true);
  (autoPublishDecision as jest.Mock).mockResolvedValue({ allowed: true });
  (checkSystemPolicy as jest.Mock).mockResolvedValue({ allowed: true });
  (checkMemberPermission as jest.Mock).mockResolvedValue(true);
  (publishWebsite as jest.Mock).mockResolvedValue({ ok: true, action: 'publish', release: { id: 'rel_p', origin: 'ADDITION' }, additionWentLive: 'add_1' });
  db.organizationMember.findMany.mockResolvedValue([]);
});

describe('who approves (A2)', () => {
  it('is someone other than the requester when the org has another approver', async () => {
    expect(await additionApprovers('o1', 'u_req')).toEqual({ ok: true, approvers: [OTHER], selfApproval: false });
    expect(await mayDecide('o1', 'u_req', 'u_req')).toMatchObject({ ok: false, error: expect.stringMatching(/Another approver/) });
    expect(await mayDecide('o1', 'u_appr', 'u_req')).toEqual({ ok: true });
  });

  it('is the requester alone when they are the only approver, unless a policy denies self_approve', async () => {
    (approversFor as jest.Mock).mockResolvedValue([ME]);
    expect(await additionApprovers('o1', 'u_req')).toEqual({ ok: true, approvers: [ME], selfApproval: true });
    expect(await mayDecide('o1', 'u_req', 'u_req')).toEqual({ ok: true });
    (checkSystemPolicy as jest.Mock).mockResolvedValue({ allowed: false });
    expect(await additionApprovers('o1', 'u_req')).toMatchObject({ ok: false, reason: 'self_denied' });
    expect(checkSystemPolicy).toHaveBeenCalledWith('o1', 'websites', 'self_approve');
    expect(await mayDecide('o1', 'u_req', 'u_req')).toMatchObject({ ok: false });
  });

  it('fails closed when the policy engine cannot be read', async () => {
    (approversFor as jest.Mock).mockResolvedValue([ME]);
    (checkSystemPolicy as jest.Mock).mockRejectedValue(new Error('down'));
    expect(await additionApprovers('o1', 'u_req')).toMatchObject({ ok: false, reason: 'self_denied' });
  });

  it('is nobody when the org has no approver', async () => {
    (approversFor as jest.Mock).mockResolvedValue([]);
    expect(await additionApprovers('o1', 'u_req')).toMatchObject({ ok: false, reason: 'nobody' });
  });
});

describe('askForApproval', () => {
  it('records who was asked, which decides whether the requester may ever decide it', async () => {
    await askForApproval({ orgId: 'o1', websiteId: 'w1', additionId: 'add_1', userId: 'u_req', now: NOW });
    expect(db.additionRequest.updateMany.mock.calls[0][0].data.fit.approval).toEqual({ askedOthers: 1, askedAt: NOW.toISOString() });
  });

  it('opens an ADDITION approval on the preview release and tells the approvers, not the requester', async () => {
    const out = await askForApproval({ orgId: 'o1', websiteId: 'w1', additionId: 'add_1', userId: 'u_req', now: NOW });
    expect(out).toMatchObject({ ok: true, approvers: 1, selfApproval: false });
    expect(reconcileStale).toHaveBeenCalledWith('w1');
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'add_1', status: 'PREVIEW_READY', previewReleaseId: 'rel_p' }, data: { status: 'AWAITING_APPROVAL' } });
    const upsert = db.releaseApproval.upsert.mock.calls[0][0];
    expect(upsert.where).toEqual({ releaseId: 'rel_p' });
    expect(upsert.create).toMatchObject({ source: 'ADDITION', additionRequestId: 'add_1', runId: null, token: null, status: 'PENDING', expiresAt: new Date('2026-12-17T12:00:00Z') });
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({ type: 'ADDITION_APPROVAL_REQUESTED', recipientIds: ['u_appr'] });
  });

  it('is only for the requester, a ready preview that passed its checks, and an org where someone may approve', async () => {
    expect(await askForApproval({ orgId: 'o1', websiteId: 'w1', additionId: 'add_1', userId: 'u_x' })).toMatchObject({ ok: false, status: 409 });
    db.additionRequest.findFirst.mockResolvedValueOnce({ ...REQUEST, status: 'STALE' });
    expect(await askForApproval({ orgId: 'o1', websiteId: 'w1', additionId: 'add_1', userId: 'u_req' })).toMatchObject({ ok: false, error: expect.stringMatching(/fresh preview/) });
    db.siteRelease.findFirst.mockResolvedValueOnce({ verification: null });
    expect(await askForApproval({ orgId: 'o1', websiteId: 'w1', additionId: 'add_1', userId: 'u_req' })).toMatchObject({ ok: false, status: 422 });
    (approversFor as jest.Mock).mockResolvedValue([]);
    expect(await askForApproval({ orgId: 'o1', websiteId: 'w1', additionId: 'add_1', userId: 'u_req' })).toMatchObject({ ok: false, status: 409, reason: 'nobody' });
    expect(db.releaseApproval.upsert).not.toHaveBeenCalled();
  });

  it('never takes over a release whose approval belongs to something else', async () => {
    db.releaseApproval.findUnique.mockResolvedValueOnce({ source: 'RUN', additionRequestId: null });
    await expect(askForApproval({ orgId: 'o1', websiteId: 'w1', additionId: 'add_1', userId: 'u_req' })).rejects.toThrow(/another approval/);
    expect(db.releaseApproval.upsert).not.toHaveBeenCalled();
  });
});

describe('decideAddition', () => {
  const PENDING = { id: 'ap_1', releaseId: 'rel_p', source: 'ADDITION', websiteId: 'w1', organizationId: 'o1', additionRequestId: 'add_1', status: 'PENDING', expiresAt: new Date('2026-12-17T12:00:00Z') };
  const decide = (decision: 'approve' | 'reject', userId = 'u_appr', note?: string) => decideAddition({ orgId: 'o1', websiteId: 'w1', releaseId: 'rel_p', userId, decision, note, now: NOW });
  beforeEach(() => {
    db.releaseApproval.findUnique.mockResolvedValue(PENDING);
    db.additionRequest.findFirst.mockResolvedValue({ ...REQUEST, status: 'AWAITING_APPROVAL' });
  });

  it('approves and puts it live at once (D1), then the draft gets the section and the requester hears', async () => {
    db.additionRequest.findFirst.mockResolvedValueOnce({ ...REQUEST, status: 'AWAITING_APPROVAL' }).mockResolvedValueOnce({ ...REQUEST, status: 'LIVE' });
    // The live release has the section as it went live (with its background), after the hero.
    db.siteRelease.findFirst.mockResolvedValue({ spec: { pages: [{ slug: '', sections: [{ id: 'hero-1', type: 'hero' }, { id: 'add-add_1', type: 'bio', style: { background: 'alt' } }, { type: 'issues' }] }] } });
    // The draft has gained a section above the hero since.
    db.page.findFirst.mockResolvedValue({ id: 'p1', content: { sections: [{ type: 'notice' }, { id: 'hero-1', type: 'hero' }, { type: 'issues' }] }, updatedAt: NOW });
    db.page.updateMany.mockResolvedValue({ count: 1 });
    expect(await decide('approve')).toEqual({ ok: true, status: 'APPROVED', selfApproved: false, live: true, liveUrl: 'https://avery.campaign-sites.com' });
    expect(db.releaseApproval.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'ap_1', status: 'PENDING' }, data: { status: 'APPROVED', decidedBy: 'u_appr' } });
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'add_1', status: 'AWAITING_APPROVAL', previewReleaseId: 'rel_p', baseReleaseId: 'rel_live' }, data: { status: 'APPROVED' } });
    expect((publishWebsite as jest.Mock).mock.calls[0][2]).toEqual({ releaseId: 'rel_p' });
    const sections = db.page.updateMany.mock.calls[0][0].data.content.sections;
    expect(sections.map((x: { type: string }) => x.type)).toEqual(['notice', 'hero', 'bio', 'issues']);
    expect(sections[2]).toEqual({ id: 'add-add_1', type: 'bio', style: { background: 'alt' } });
    expect(db.page.updateMany.mock.calls[0][0].where).toEqual({ id: 'p1', updatedAt: NOW });
    expect((createNotification as jest.Mock).mock.calls.at(-1)[0]).toMatchObject({ type: 'ADDITION_LIVE', recipientIds: ['u_req'] });
  });

  it('publishes when only automatic publishing is denied (the approval is the person it asks for)', async () => {
    (autoPublishDecision as jest.Mock).mockResolvedValue({ allowed: false, reason: 'auto_publish denied', approvable: true });
    expect(await decide('approve')).toMatchObject({ live: true });
  });

  it('holds an approval for a person to publish when publishing is held, or the org publishes by hand', async () => {
    (autoPublishDecision as jest.Mock).mockResolvedValue({ allowed: false, reason: 'websites.publish is denied by a parent organization', approvable: false });
    expect(await decide('approve')).toEqual({ ok: true, status: 'APPROVED', selfApproved: false, live: false, held: 'websites.publish is denied by a parent organization' });
    (autoPublishDecision as jest.Mock).mockResolvedValue({ allowed: true });
    (publishWhenApproved as jest.Mock).mockResolvedValue(false);
    expect(await decide('approve')).toMatchObject({ live: false, held: expect.stringMatching(/by hand/) });
    expect(publishWebsite).not.toHaveBeenCalled();
  });

  it('turns it down: the release is rejected and the requester gets the note', async () => {
    expect(await decide('reject', 'u_appr', '  Not before the debate.  ')).toEqual({ ok: true, status: 'REJECTED', selfApproved: false });
    expect(db.releaseApproval.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'REJECTED', note: 'Not before the debate.' });
    expect(db.siteRelease.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'rel_p', websiteId: 'w1', status: 'READY' }, data: { status: 'REJECTED' } });
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({ type: 'ADDITION_UPDATED', recipientIds: ['u_req'], body: expect.stringContaining('Not before the debate.') });
    expect(publishWebsite).not.toHaveBeenCalled();
  });

  it('lets a sole approver approve their own request, marked as such, but not once others were asked', async () => {
    (approversFor as jest.Mock).mockResolvedValue([ME]);
    expect(await decide('approve', 'u_req')).toMatchObject({ ok: true, selfApproved: true });
    jest.clearAllMocks();
    db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
    // The other approver who was asked was removed since: still not the requester's to decide.
    db.additionRequest.findFirst.mockResolvedValue({ ...REQUEST, status: 'AWAITING_APPROVAL', fit: { ...REQUEST.fit, approval: { askedOthers: 1 } } });
    expect(await decide('approve', 'u_req')).toMatchObject({ ok: false, status: 403, error: expect.stringMatching(/Other approvers were asked/) });
    expect(db.releaseApproval.updateMany).not.toHaveBeenCalled();
  });

  it('tells the people who may publish when an approval is held for them', async () => {
    (publishWhenApproved as jest.Mock).mockResolvedValue(false);
    db.organizationMember.findMany.mockResolvedValue([{ userId: 'u_pub', role: 'ADMIN', customRole: null, user: { email: 'pub@example.org', notificationSettings: null } }]);
    await decide('approve');
    expect((createNotification as jest.Mock).mock.calls.map((c) => c[0].recipientIds)).toContainEqual(['u_pub']);
  });

  it('refuses the requester while someone else may decide, and anyone who is not an approver', async () => {
    expect(await decide('approve', 'u_req')).toMatchObject({ ok: false, status: 403 });
    (canApprove as jest.Mock).mockResolvedValue(false);
    expect(await decide('approve', 'u_other')).toMatchObject({ ok: false, status: 403 });
    expect(db.releaseApproval.updateMany).not.toHaveBeenCalled();
  });

  it('never decides on a preview of an older live site: it is refreshed instead', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, liveReleaseId: 'rel_newer' });
    expect(await decide('approve')).toMatchObject({ ok: false, status: 409, reason: 'addition_stale' });
    expect(reconcileStale).toHaveBeenCalledWith('w1');
    expect(db.releaseApproval.updateMany).not.toHaveBeenCalled();
  });

  it('closes nothing when it lost a race: the approval and the request move together', async () => {
    db.additionRequest.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await decide('approve')).toMatchObject({ ok: false, status: 409 });
    expect(publishWebsite).not.toHaveBeenCalled();
  });

  it('refuses an expired, decided, or someone else\'s request', async () => {
    db.releaseApproval.findUnique.mockResolvedValueOnce({ ...PENDING, expiresAt: new Date('2026-12-01') });
    expect(await decide('approve')).toMatchObject({ status: 410 });
    db.releaseApproval.findUnique.mockResolvedValueOnce({ ...PENDING, status: 'APPROVED' });
    expect(await decide('approve')).toMatchObject({ status: 409 });
    db.releaseApproval.findUnique.mockResolvedValueOnce({ ...PENDING, organizationId: 'o_other' });
    expect(await decide('approve')).toMatchObject({ status: 404 });
  });
});

describe('afterAdditionLive', () => {
  it('adds the section to the draft only once', async () => {
    db.additionRequest.findFirst.mockResolvedValue({ ...REQUEST, status: 'LIVE' });
    db.page.findFirst.mockResolvedValue({ id: 'p1', content: { sections: [{ type: 'hero' }, { id: 'add-add_1', type: 'bio' }] }, updatedAt: NOW });
    await afterAdditionLive({ orgId: 'o1', websiteId: 'w1', releaseId: 'rel_p', userId: 'u_appr' });
    expect(db.page.updateMany).not.toHaveBeenCalled();
  });

  it('does not tell a requester who may no longer ask for additions', async () => {
    db.additionRequest.findFirst.mockResolvedValue({ ...REQUEST, status: 'LIVE' });
    db.page.findFirst.mockResolvedValue(null);
    (checkMemberPermission as jest.Mock).mockResolvedValue(false);
    await afterAdditionLive({ orgId: 'o1', websiteId: 'w1', releaseId: 'rel_p', userId: 'u_appr' });
    expect(createNotification).not.toHaveBeenCalled();
  });
});

describe('sweepAdditions', () => {
  it('reminds once after 48 hours, expires after 7 days, and marks a fit whose run died as failed', async () => {
    db.releaseApproval.findMany
      .mockResolvedValueOnce([{ id: 'ap_r', organizationId: 'o1', websiteId: 'w1', releaseId: 'rel_p', additionRequestId: 'add_1', requestedBy: 'u_req' }])
      .mockResolvedValueOnce([{ id: 'ap_x', organizationId: 'o1', websiteId: 'w1', additionRequestId: 'add_2' }]);
    db.additionRequest.findFirst.mockResolvedValueOnce(REQUEST).mockResolvedValueOnce({ id: 'add_2', title: 'Old', requestedById: 'u_req' });
    db.additionRequest.findMany.mockResolvedValueOnce([{ id: 'add_3', buildJobId: 'job_3', websiteId: 'w1' }]);
    expect(await sweepAdditions({ now: NOW })).toEqual({ reminded: 1, expired: 1, heldExpired: 0, stuckFits: 1 });
    expect(db.releaseApproval.findMany.mock.calls[0][0].where).toMatchObject({ source: 'ADDITION', status: 'PENDING', remindedAt: null });
    expect(db.releaseApproval.updateMany).toHaveBeenCalledWith({ where: { id: 'ap_x', status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: NOW } });
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'add_2', websiteId: 'w1', status: 'AWAITING_APPROVAL' }, data: { status: 'EXPIRED' } });
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'add_3', status: 'FITTING', buildJobId: 'job_3' }, data: expect.objectContaining({ status: 'FIT_FAILED' }) }));
    expect(db.buildJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'job_3', websiteId: 'w1', status: { in: ['PENDING', 'IN_PROGRESS'] } } }));
  });
});

describe('held approvals', () => {
  it('lapse after 14 days without anyone putting them live', async () => {
    db.releaseApproval.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ organizationId: 'o1', websiteId: 'w1', additionRequestId: 'add_9' }]);
    db.additionRequest.findFirst.mockResolvedValueOnce({ id: 'add_9', title: 'Held', requestedById: 'u_req' });
    expect(await sweepAdditions({ now: NOW })).toMatchObject({ heldExpired: 1 });
    expect(db.releaseApproval.findMany.mock.calls[2][0].where).toMatchObject({ source: 'ADDITION', status: 'APPROVED', additionRequest: { status: 'APPROVED' }, decidedAt: { lte: new Date('2026-11-26T12:00:00Z') } });
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'add_9', websiteId: 'w1', status: 'APPROVED' }, data: { status: 'EXPIRED' } });
  });
});

describe('afterAdditionLive on a page the draft renamed or filled', () => {
  it('skips the draft without failing, and still tells the requester', async () => {
    db.additionRequest.findFirst.mockResolvedValue({ ...REQUEST, status: 'LIVE' });
    db.siteRelease.findFirst.mockResolvedValue({ spec: { pages: [{ slug: '', sections: [{ id: 'add-add_1', type: 'bio' }] }] } });
    db.page.findFirst.mockResolvedValue(null);
    await afterAdditionLive({ orgId: 'o1', websiteId: 'w1', releaseId: 'rel_p', userId: 'u_appr' });
    expect(db.page.updateMany).not.toHaveBeenCalled();
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({ type: 'ADDITION_LIVE' });
  });
});

describe('afterAdditionLive for a new page (ADD-18)', () => {
  const NEW_PAGE = { ...REQUEST, status: 'LIVE', pageSlug: 'water', newPage: { title: 'Water', navLabel: null, inMenu: true, intro: 'Clean water.' } };
  const LIVE_PAGE = { slug: 'water', title: 'Water', description: 'Clean water.', navLabel: 'H2O', sections: [{ id: 'addh-add_1', type: 'hero' }, { id: 'add-add_1', type: 'bio' }] };
  const live = () => afterAdditionLive({ orgId: 'o1', websiteId: 'w1', releaseId: 'rel_p', userId: 'u_appr' });
  const draftPage = (slug: string, content: object = { sections: [] }) => ({ path: `/${slug}`, title: slug.toUpperCase(), content });

  beforeEach(() => {
    db.additionRequest.findFirst.mockResolvedValue(NEW_PAGE);
    db.siteRelease.findFirst.mockResolvedValue({ spec: { pages: [{ slug: '', sections: [] }, LIVE_PAGE] } });
    db.page.findMany.mockResolvedValue([draftPage('')]);
  });

  it('adds the page to the draft as it went live, by its own address', async () => {
    await live();
    expect(db.siteRelease.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'rel_p', websiteId: 'w1' } }));
    expect(db.page.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { websiteId: 'w1' } }));
    expect(db.page.create).toHaveBeenCalledWith({
      data: { websiteId: 'w1', path: '/water', title: 'Water', content: { sections: LIVE_PAGE.sections, navLabel: 'H2O' }, seo: { description: 'Clean water.' } },
    });
    expect(db.page.updateMany).not.toHaveBeenCalled();
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({ type: 'ADDITION_LIVE', body: expect.not.stringMatching(/draft/) });
  });

  it('keeps it out of a draft menu that is full, though the live menu had room', async () => {
    db.page.findMany.mockResolvedValue([draftPage(''), ...['a', 'b', 'c', 'd', 'e', 'f'].map((x) => draftPage(x))]);
    await live();
    expect(db.page.create.mock.calls[0][0].data.content).toEqual({ sections: LIVE_PAGE.sections, hideFromNav: true });
  });

  it('leaves a draft at its page limit as it is, and tells the requester why', async () => {
    db.page.findMany.mockResolvedValue([draftPage(''), ...Array.from({ length: 11 }, (_, i) => draftPage(`p${i}`, { sections: [], hideFromNav: true }))]);
    await live();
    expect(db.page.create).not.toHaveBeenCalled();
    expect((createNotification as jest.Mock).mock.calls[0][0].body).toMatch(/not in the editor’s draft yet, because the draft already has 12 pages/);
  });

  it('keeps a page the draft has at the same address, however its path is written, and does not add it twice', async () => {
    db.page.findMany.mockResolvedValue([draftPage(''), { path: 'water/', title: 'Mine', content: { sections: [{ id: 'other' }] } }]);
    await live();
    expect((createNotification as jest.Mock).mock.calls[0][0].body).toMatch(/draft already has its own page at \/water/);
    jest.clearAllMocks();
    db.page.findMany.mockResolvedValue([draftPage(''), { path: '/water', title: 'Water', content: { sections: LIVE_PAGE.sections } }]);
    await live();
    expect(db.page.create).not.toHaveBeenCalled();
    expect((createNotification as jest.Mock).mock.calls[0][0].body).not.toMatch(/draft/);
  });

  it('loses a race with an editor save quietly, and still tells the requester', async () => {
    const { Prisma } = jest.requireActual('@prisma/client');
    db.page.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '5.22.0' }));
    await live();
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({ type: 'ADDITION_LIVE' });
  });

  it('adds nothing when the page is not in the release that went live', async () => {
    db.siteRelease.findFirst.mockResolvedValue({ spec: { pages: [{ slug: '', sections: [] }] } });
    await live();
    expect(db.page.create).not.toHaveBeenCalled();
  });
});

describe('tellWithdrawn (ADD-23)', () => {
  const REQ = { id: 'add_1', title: 'Schools plan', requestedById: 'u_req' };
  const people = [
    { userId: 'u_req', email: null, disabledTypes: [] },
    { userId: 'u_appr', email: null, disabledTypes: [] },
  ];
  beforeEach(() => {
    jest.clearAllMocks();
    db.website.findUnique.mockResolvedValue({ id: 'w1', slug: 'avery', name: 'Avery for Senate', organizationId: 'o1', liveReleaseId: 'rel', domains: [] });
    (approversFor as jest.Mock).mockResolvedValue(people);
    db.user.findUnique.mockResolvedValue({ email: null, notificationSettings: null });
  });

  it('tells the approvers waiting on it, never the one who withdrew it', async () => {
    await tellWithdrawn({ orgId: 'o1', websiteId: 'w1', request: REQ, from: 'AWAITING_APPROVAL', actorId: 'u_req' });
    const calls = (createNotification as jest.Mock).mock.calls.map((c) => c[0]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ type: 'ADDITION_UPDATED', recipientIds: ['u_appr'], title: 'Withdrawn: Schools plan', orgId: 'o1' });
  });

  it('tells nobody waiting when nobody was asked yet, and the requester when an approver withdrew it', async () => {
    await tellWithdrawn({ orgId: 'o1', websiteId: 'w1', request: REQ, from: 'PREVIEW_READY', actorId: 'u_req' });
    expect(createNotification).not.toHaveBeenCalled();
    await tellWithdrawn({ orgId: 'o1', websiteId: 'w1', request: REQ, from: 'FITTING', actorId: 'u_appr' });
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({ recipientIds: ['u_req'], body: expect.stringMatching(/An approver withdrew/) });
  });
});
