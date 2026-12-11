/**
 * @jest-environment node
 *
 * ADD-16: what the app is told about a site addition, and when a site's
 * addition waits on someone. The app's buttons follow these; the approve and
 * publish routes still check everything again.
 */
jest.mock('@/lib/database', () => ({ prisma: { additionRequest: { findMany: jest.fn() } } }));
jest.mock('@/lib/addition-approval', () => ({
  HELD_APPROVAL_EXPIRES_AFTER_MS: 14 * 86_400_000,
  askedOthers: (fit: { approval?: { askedOthers?: number } } | null) => fit?.approval?.askedOthers ?? 0,
  mayDecide: jest.fn(),
}));
jest.mock('@/lib/release-approvals', () => ({ canApprove: jest.fn() }));
jest.mock('@/lib/additions', () => ({ requesters: jest.fn(), WITHDRAWABLE_STATUSES: jest.requireActual('@/lib/additions').WITHDRAWABLE_STATUSES }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ isOrgAccessible: jest.fn() }));
jest.mock('@/lib/member-policy', () => ({ checkMemberPermission: jest.fn(async () => true) }));

import { prisma } from '@/lib/database';
import { mayDecide } from '@/lib/addition-approval';
import { canApprove } from '@/lib/release-approvals';
import { requesters } from '@/lib/additions';
import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { additionWaits, additionsForReleases } from '@/lib/addition-mobile';

const db = prisma as unknown as { additionRequest: { findMany: jest.Mock } };
const REQ = { id: 'add1', title: 'Rides to the polls', status: 'AWAITING_APPROVAL', requestedById: 'u_bo', previewReleaseId: 'ra', baseReleaseId: 'live', fit: { flagged: true, approval: { askedOthers: 2 } } };
const LATER = new Date(Date.now() + 86_400_000);
const EARLIER = new Date(Date.now() - 86_400_000);

beforeEach(() => {
  jest.clearAllMocks();
  db.additionRequest.findMany.mockResolvedValue([REQ]);
  (requesters as jest.Mock).mockResolvedValue(new Map([['u_bo', { id: 'u_bo', name: 'Bo', email: 'bo@x.org' }]]));
  (isOrgAccessible as jest.Mock).mockResolvedValue(true);
  (canApprove as jest.Mock).mockResolvedValue(true);
  (mayDecide as jest.Mock).mockResolvedValue({ ok: true });
});

const releases = [
  { id: 'ra', origin: 'ADDITION', approval: { status: 'PENDING', expiresAt: LATER, decidedAt: null } },
  { id: 'live', origin: 'RUN', approval: null },
];
const describeFor = (userId: string, liveReleaseId = 'live', list = releases) => additionsForReleases({ orgId: 'o1', websiteId: 'w1', userId, liveReleaseId, releases: list });

describe('additionsForReleases', () => {
  it('describes an addition release, and says the caller may decide only when mayDecide does (A2)', async () => {
    const out = await describeFor('u_ann');
    expect(out.get('ra')).toEqual({ id: 'add1', title: 'Rides to the polls', status: 'AWAITING_APPROVAL', requestedBy: 'Bo', mine: false, canWithdraw: false, canDecide: true, stale: false, flagged: true, lapsesAt: null, newPageTitle: null });
    expect(out.has('live')).toBe(false);
    // Only this website's requests, by their preview releases; names as the web shows them.
    expect(db.additionRequest.findMany.mock.calls[0][0].where).toEqual({ websiteId: 'w1', previewReleaseId: { in: ['ra'] } });
    expect(requesters).toHaveBeenCalledWith(['u_bo'], 'o1');

    // Their own request, after other approvers were asked: never theirs to decide.
    expect((await describeFor('u_bo')).get('ra')).toMatchObject({ mine: true, canWithdraw: true, canDecide: false });
    expect(mayDecide).not.toHaveBeenCalled();
    // Their own, as the sole approver: as mayDecide says, asked once.
    db.additionRequest.findMany.mockResolvedValue([{ ...REQ, fit: {} }, { ...REQ, id: 'add2', previewReleaseId: 'rb', fit: {} }]);
    const two = [...releases, { id: 'rb', origin: 'ADDITION', approval: { status: 'PENDING', expiresAt: LATER, decidedAt: null } }];
    const own = await describeFor('u_bo', 'live', two);
    expect([own.get('ra')?.canDecide, own.get('rb')?.canDecide]).toEqual([true, true]);
    expect(mayDecide).toHaveBeenCalledTimes(1);
    expect(mayDecide).toHaveBeenCalledWith('o1', 'u_bo', 'u_bo', 0);
  });

  it('nothing is decidable once expired, outdated, or while the organization is suspended', async () => {
    expect((await describeFor('u_ann', 'live', [{ ...releases[0], approval: { status: 'PENDING', expiresAt: EARLIER, decidedAt: null } }])).get('ra')).toMatchObject({ canDecide: false });
    expect((await describeFor('u_ann', 'newer')).get('ra')).toMatchObject({ canDecide: false, stale: true });
    (isOrgAccessible as jest.Mock).mockResolvedValue(false);
    expect((await describeFor('u_ann')).get('ra')).toMatchObject({ canDecide: false });
  });

  it('a requester who left is a former member', async () => {
    (requesters as jest.Mock).mockResolvedValue(new Map([['u_bo', { id: 'u_bo', name: 'A former member', email: '' }]]));
    expect((await describeFor('u_ann')).get('ra')?.requestedBy).toBe('A former member');
  });

  it('an approved one says when it lapses: 14 days after the decision', async () => {
    db.additionRequest.findMany.mockResolvedValue([{ ...REQ, status: 'APPROVED' }]);
    const decided = new Date('2026-12-01T10:00:00Z');
    const out = await describeFor('u_ann', 'live', [{ ...releases[0], approval: { status: 'APPROVED', expiresAt: EARLIER, decidedAt: decided } }]);
    expect(out.get('ra')?.lapsesAt).toBe('2026-12-15T10:00:00.000Z');
  });

  it('a non-approver is never told it may decide, nor what the review flagged', async () => {
    (canApprove as jest.Mock).mockResolvedValue(false);
    expect((await describeFor('u_member')).get('ra')).toMatchObject({ canDecide: false, flagged: null });
  });

  it('nothing to decide without an open request on that release', async () => {
    db.additionRequest.findMany.mockResolvedValue([{ ...REQ, status: 'APPROVED' }]);
    expect((await describeFor('u_ann')).get('ra')).toMatchObject({ status: 'APPROVED', canDecide: false });
    expect(mayDecide).not.toHaveBeenCalled();
  });

  it('a preview made on an older live site is stale', async () => {
    expect((await describeFor('u_ann', 'newer')).get('ra')).toMatchObject({ stale: true });
  });

  it('asks nothing when no release is an addition', async () => {
    const out = await additionsForReleases({ orgId: 'o1', websiteId: 'w1', userId: 'u', liveReleaseId: 'live', releases: [releases[1]] });
    expect(out.size).toBe(0);
    expect(db.additionRequest.findMany).not.toHaveBeenCalled();
  });
});

describe('additionWaits', () => {
  const sites = [{ id: 'w1', liveReleaseId: 'live' }];
  const can = { canPublish: true, canApprove: true };

  it('an open request this person may decide on flags the site for approval', async () => {
    db.additionRequest.findMany.mockResolvedValue([{ ...REQ, websiteId: 'w1', approval: { status: 'PENDING', expiresAt: LATER, decidedAt: null } }]);
    expect((await additionWaits('o1', 'u_ann', sites, can)).get('w1')).toBe('approval');
    expect(db.additionRequest.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: 'o1', websiteId: { in: ['w1'] }, status: { in: ['AWAITING_APPROVAL', 'APPROVED'] } });

    // The requester, after others were asked.
    expect((await additionWaits('o1', 'u_bo', sites, can)).has('w1')).toBe(false);
    // Expired, not yet swept.
    db.additionRequest.findMany.mockResolvedValue([{ ...REQ, websiteId: 'w1', approval: { status: 'PENDING', expiresAt: EARLIER, decidedAt: null } }]);
    expect((await additionWaits('o1', 'u_ann', sites, can)).has('w1')).toBe(false);
  });

  it('an approved one held for a publisher flags it for publishing, on today’s live site only', async () => {
    // Its decision deadline has passed; what counts is the 14 days to publish it.
    const held = (decidedAt: Date) => [{ ...REQ, websiteId: 'w1', status: 'APPROVED', approval: { status: 'APPROVED', expiresAt: EARLIER, decidedAt } }];
    db.additionRequest.findMany.mockResolvedValue(held(EARLIER));
    expect((await additionWaits('o1', 'u_ann', sites, can)).get('w1')).toBe('publish');
    expect((await additionWaits('o1', 'u_ann', [{ id: 'w1', liveReleaseId: 'newer' }], can)).has('w1')).toBe(false);
    db.additionRequest.findMany.mockResolvedValue(held(new Date(Date.now() - 15 * 86_400_000)));
    expect((await additionWaits('o1', 'u_ann', sites, can)).has('w1')).toBe(false);
  });

  it('asks only for what this person could act on', async () => {
    expect((await additionWaits('o1', 'u', sites, { canPublish: false, canApprove: false })).size).toBe(0);
    expect(db.additionRequest.findMany).not.toHaveBeenCalled();
    db.additionRequest.findMany.mockResolvedValue([]);
    await additionWaits('o1', 'u', sites, { canPublish: true, canApprove: false });
    expect(db.additionRequest.findMany.mock.calls[0][0].where.status).toEqual({ in: ['APPROVED'] });
    // A suspended organization's approvers decide nothing.
    (isOrgAccessible as jest.Mock).mockResolvedValue(false);
    db.additionRequest.findMany.mockClear();
    await additionWaits('o1', 'u', sites, { canPublish: false, canApprove: true });
    expect(db.additionRequest.findMany).not.toHaveBeenCalled();
  });
});
