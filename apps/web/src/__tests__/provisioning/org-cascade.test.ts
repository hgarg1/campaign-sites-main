/**
 * @jest-environment node
 *
 * PW-302: sites follow their org's effective status. A site taken down by the
 * cascade gets its own mode back when the org is active again; a site
 * suspended by hand stays suspended. The PostgreSQL behaviour (closure table,
 * co-parents, re-parenting) is in src/sim/scenarios-hierarchy.ts.
 */
const db = {
  organization: { findMany: jest.fn() },
  organizationAncestry: { findMany: jest.fn() },
  website: { findMany: jest.fn(), updateMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn() }));

import { revalidateSite } from '@campaignsites/provisioning-core';
import { applyOrgStatus, cascadeOrgIds, combineStatus } from '@/lib/org-cascade';

const revalidate = revalidateSite as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  revalidate.mockResolvedValue(true);
  db.website.updateMany.mockResolvedValue({ count: 1 });
});

describe('combineStatus', () => {
  it('takes the worst of the org and its ancestors', () => {
    expect(combineStatus('ACTIVE', [])).toBe('ACTIVE');
    expect(combineStatus('ACTIVE', ['ACTIVE', 'SUSPENDED'])).toBe('SUSPENDED');
    expect(combineStatus('SUSPENDED', ['ACTIVE'])).toBe('SUSPENDED');
    expect(combineStatus('ACTIVE', ['SUSPENDED', 'DEACTIVATED'])).toBe('DEACTIVATED');
    expect(combineStatus('DEACTIVATED', [])).toBe('DEACTIVATED');
  });
});

describe('cascadeOrgIds', () => {
  it('is the org and everything below it, once each', async () => {
    db.organizationAncestry.findMany.mockResolvedValue([{ descendantId: 'root' }, { descendantId: 'a' }, { descendantId: 'b' }]);
    expect(await cascadeOrgIds('root')).toEqual(['root', 'a', 'b']);
  });
});

describe('applyOrgStatus', () => {
  /** Orgs: `down` is suspended through its parent `p`; `up` and its parent are active. */
  function tree() {
    db.organization.findMany.mockResolvedValue([
      { id: 'down', ownStatus: 'ACTIVE' },
      { id: 'up', ownStatus: 'ACTIVE' },
    ]);
    db.organizationAncestry.findMany.mockResolvedValue([
      { descendantId: 'down', ancestor: { ownStatus: 'SUSPENDED' } },
      { descendantId: 'up', ancestor: { ownStatus: 'ACTIVE' } },
    ]);
  }

  it("takes a suspended org's sites down, keeping each site's mode, and purges the renderer at once", async () => {
    tree();
    db.website.findMany
      .mockResolvedValueOnce([{ id: 's1', mode: 'NORMAL' }, { id: 's2', mode: 'MAINTENANCE' }]) // to take down
      .mockResolvedValueOnce([]) // to restore
      .mockResolvedValueOnce([
        { id: 's1', slug: 'jordan', domains: [{ hostname: 'jordan.org' }] },
        { id: 's2', slug: 'casey', domains: [] },
      ]);
    const out = await applyOrgStatus(['down', 'up']);
    expect(out).toEqual({ suspended: 2, restored: 0, purgeFailed: 0 });
    expect(db.website.findMany.mock.calls[0][0].where).toEqual({ organizationId: { in: ['down'] }, mode: { not: 'SUSPENDED' } });
    expect(db.website.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['s1'] }, mode: 'NORMAL' }, data: { mode: 'SUSPENDED', modeBeforeSuspension: 'NORMAL', modeChangedAt: expect.any(Date) } });
    expect(db.website.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['s2'] }, mode: 'MAINTENANCE' },
      data: { mode: 'SUSPENDED', modeBeforeSuspension: 'MAINTENANCE', modeChangedAt: expect.any(Date) },
    });
    expect(revalidate).toHaveBeenCalledWith({ slug: 'jordan', hostnames: ['jordan.org'] }, { immediate: true });
  });

  it('restores only sites the cascade took down, to the mode they had', async () => {
    tree();
    db.website.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 's3', modeBeforeSuspension: 'NORMAL' }])
      .mockResolvedValueOnce([{ id: 's3', slug: 'riley', domains: [] }]);
    const out = await applyOrgStatus(['down', 'up']);
    expect(out).toEqual({ suspended: 0, restored: 1, purgeFailed: 0 });
    expect(db.website.findMany.mock.calls[1][0].where).toEqual({
      organizationId: { in: ['up'] },
      mode: 'SUSPENDED',
      modeBeforeSuspension: { not: null },
    });
    expect(db.website.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['s3'] }, mode: 'SUSPENDED', modeBeforeSuspension: 'NORMAL' },
      data: { mode: 'NORMAL', modeBeforeSuspension: null, modeChangedAt: expect.any(Date) },
    });
  });

  it('counts what was written: a site whose mode changed after the read is skipped, yet still purged', async () => {
    tree();
    db.website.findMany
      .mockResolvedValueOnce([{ id: 's1', mode: 'NORMAL' }, { id: 's2', mode: 'MAINTENANCE' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 's1', slug: 'jordan', domains: [] },
        { id: 's2', slug: 'casey', domains: [] },
      ]);
    db.website.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await applyOrgStatus(['down', 'up'])).toEqual({ suspended: 1, restored: 0, purgeFailed: 0 });
    expect(revalidate).toHaveBeenCalledTimes(2);
  });

  it('counts sites the renderer could not be told about, without failing', async () => {
    tree();
    revalidate.mockResolvedValue(false);
    db.website.findMany
      .mockResolvedValueOnce([{ id: 's1', mode: 'NORMAL' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 's1', slug: 'jordan', domains: [] }]);
    expect(await applyOrgStatus(['down', 'up'])).toEqual({ suspended: 1, restored: 0, purgeFailed: 1 });
  });

  it('leaves orgs that no longer exist alone', async () => {
    db.organization.findMany.mockResolvedValue([]);
    db.organizationAncestry.findMany.mockResolvedValue([]);
    expect(await applyOrgStatus(['gone'])).toEqual({ suspended: 0, restored: 0, purgeFailed: 0 });
    expect(db.website.findMany).not.toHaveBeenCalled();
  });
});
