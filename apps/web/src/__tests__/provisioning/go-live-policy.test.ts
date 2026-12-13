/**
 * @jest-environment node
 */

const db = { website: { findUnique: jest.fn() }, billingPlan: { findMany: jest.fn(async () => require('../billing/helpers').SEEDED_PLAN_ROWS) } };
jest.mock('@/lib/database', () => ({ prisma: db }));
const mockEntitlements = jest.fn();
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/system-policy', () => ({ checkSystemPolicy: jest.fn() }));
jest.mock('@/lib/org-policy', () => ({ checkOrgPolicy: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ isOrgAccessible: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ ...jest.requireActual('@campaignsites/provisioning-core'), publishWebsite: jest.fn() }));

import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { autoPublishDecision, goLiveAfterJob } from '@/lib/go-live-policy';
import { checkOrgPolicy } from '@/lib/org-policy';
import { publishWebsite } from '@campaignsites/provisioning-core';
import { checkSystemPolicy } from '@/lib/system-policy';

const sys = checkSystemPolicy as jest.Mock;
const org = checkOrgPolicy as jest.Mock;
const site = { id: 'w1', slug: 'avery', organizationId: 'o1', liveReleaseId: null };

beforeEach(() => {
  jest.clearAllMocks();
  (isOrgAccessible as jest.Mock).mockResolvedValue(true);
  sys.mockResolvedValue({ allowed: true });
  org.mockResolvedValue({ allowed: true });
  db.website.findUnique.mockResolvedValue(site);
  (publishWebsite as jest.Mock).mockResolvedValue({ ok: true, action: 'publish' });
  mockEntitlements.mockResolvedValue(require('../billing/helpers').starterEntitlements());
});

describe('D1: automatic go-live after a job', () => {
  it('goes live when nothing in the policy engine objects', async () => {
    expect(await autoPublishDecision('o1')).toEqual({ allowed: true });
    for (const action of ['publish', 'auto_publish']) {
      expect(sys).toHaveBeenCalledWith('o1', 'websites', action);
      expect(org).toHaveBeenCalledWith('o1', 'websites', action);
    }
    const out = await goLiveAfterJob({ websiteId: 'w1', releaseId: 'rel_1', actorUserId: 'u1' });
    expect(out.live).toBe(true);
    expect(publishWebsite).toHaveBeenCalledWith(site, 'u1', { releaseId: 'rel_1' });
  });

  it.each([
    ['system policy denies publish', () => sys.mockImplementation((_o, _r, a) => ({ allowed: a !== 'publish', reason: 'frozen' }))],
    ['system policy denies auto_publish', () => sys.mockImplementation((_o, _r, a) => ({ allowed: a !== 'auto_publish' }))],
    ['a parent org denies publish', () => org.mockImplementation((_o, _r, a) => ({ allowed: a !== 'publish' }))],
    ['a parent org denies auto_publish', () => org.mockImplementation((_o, _r, a) => ({ allowed: a !== 'auto_publish', reason: 'review first' }))],
    ['the org is suspended', () => (isOrgAccessible as jest.Mock).mockResolvedValue(false)],
    ['the policy engine throws', () => sys.mockRejectedValue(new Error('db down'))],
    ['the plan cannot be read', () => mockEntitlements.mockRejectedValue(new Error('db down'))],
  ])('holds the release when %s', async (_label, arrange) => {
    arrange();
    const out = await goLiveAfterJob({ websiteId: 'w1', releaseId: 'rel_1', actorUserId: 'u1' });
    expect(out).toMatchObject({ live: false, held: true, reason: expect.any(String) });
    expect(publishWebsite).not.toHaveBeenCalled();
  });

  it('B14: holds the release of an organization on Free, with nobody asked to approve it', async () => {
    mockEntitlements.mockResolvedValue(require('../billing/helpers').freeEntitlements());
    expect(await autoPublishDecision('o1')).toEqual({
      allowed: false,
      reason: 'You’re on the Free plan, which is for drafts: publishing needs a paid plan',
      approvable: false,
    });
    expect((await goLiveAfterJob({ websiteId: 'w1', releaseId: 'rel_1', actorUserId: 'u1' })).live).toBe(false);
    expect(publishWebsite).not.toHaveBeenCalled();
  });

  it('passes the policy reason through', async () => {
    org.mockImplementation((_o, _r, a) => ({ allowed: a !== 'auto_publish', reason: 'review first' }));
    expect(await autoPublishDecision('o1')).toEqual({ allowed: false, reason: 'review first', approvable: true });
  });

  it('PW-209: only a denied auto_publish is a hold an approver can lift', async () => {
    org.mockImplementation((_o, _r, a) => ({ allowed: a !== 'publish', reason: 'no publishing' }));
    expect(await autoPublishDecision('o1')).toEqual({ allowed: false, reason: 'no publishing', approvable: false });
  });

  it('reports a publish failure as an error, not a hold', async () => {
    (publishWebsite as jest.Mock).mockResolvedValue({ ok: false, status: 409, error: 'conflict' });
    const out = await goLiveAfterJob({ websiteId: 'w1', releaseId: 'rel_1', actorUserId: 'u1' });
    expect(out).toMatchObject({ live: false, held: false, error: { status: 409 } });
  });

  it('reports a missing website', async () => {
    db.website.findUnique.mockResolvedValue(null);
    const out = await goLiveAfterJob({ websiteId: 'nope', releaseId: 'rel_1', actorUserId: 'u1' });
    expect(out).toMatchObject({ live: false, held: false, error: { status: 404 } });
  });
});
