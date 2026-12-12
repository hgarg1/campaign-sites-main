/**
 * @jest-environment node
 *
 * The tenant portal offered Reactivate on every suspended child, and the server
 * then refused it when Campaign Sites or another organization had made the
 * suspension. The hierarchy list and the child page now get each child's
 * standing as the viewing organization sees it (lib/org-standing, the same rule
 * governance enforces), with its real effective status.
 */
import { NextRequest } from 'next/server';

const db = {
  organization: { findMany: jest.fn(), findUnique: jest.fn() },
  organizationOwnership: { findMany: jest.fn() },
};
const effective = new Map<string, string>();
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/ancestry', () => ({
  getEffectiveStatus: jest.fn(async (id: string) => effective.get(id) ?? 'ACTIVE'),
  isAncestor: jest.fn(async (a: string, d: string) => a === 'parentA' && d !== 'parentA'),
  getDescendants: jest.fn(async () => [
    { id: 'kidMine', depth: 1 },
    { id: 'kidPlatform', depth: 1 },
    { id: 'kidOther', depth: 1 },
    { id: 'kidActive', depth: 1 },
    { id: 'kidNotOwned', depth: 1 },
  ]),
  // The tree has each child's effective status already: the route reuses it.
  buildOrgTree: jest.fn(async () => ({
    id: 'parentA',
    children: ['kidMine', 'kidPlatform', 'kidOther', 'kidActive', 'kidNotOwned'].map((id) => ({ id, effectiveStatus: effective.get(id), children: [] })),
  })),
}));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: jest.fn(async () => 'u1'),
  verifyOrgAccess: jest.fn(async () => ({ role: 'ADMIN', source: 'member' })),
  verifyOrgAdmin: jest.fn(async () => ({ role: 'ADMIN', source: 'member' })),
}));
jest.mock('@/lib/cross-org-auth', () => ({
  verifyAncestorAccess: jest.fn(async () => ({ hasAccess: true, role: 'ADMIN', source: 'ancestor' })),
}));

import { childStandings, describeStanding, VIEWER_HELD_REFUSAL } from '@/lib/org-standing';
import { getEffectiveStatus } from '@/lib/ancestry';
import { verifyOrgAdmin } from '@/app/api/tenant/auth-utils';
import { reactivationRefusal } from '@/lib/governance';
import { GET as hierarchy } from '@/app/api/tenant/[orgId]/hierarchy/route';
import { GET as crossAccess } from '@/app/api/tenant/[orgId]/cross-access/[targetOrgId]/route';

const ORGS = [
  { id: 'kidMine', name: 'Mine', slug: 'mine', ownStatus: 'SUSPENDED', suspendedByOrgId: 'parentA' },
  { id: 'kidPlatform', name: 'Platform', slug: 'platform', ownStatus: 'SUSPENDED', suspendedByOrgId: null },
  { id: 'kidOther', name: 'Other', slug: 'other', ownStatus: 'SUSPENDED', suspendedByOrgId: 'parentB' },
  { id: 'kidActive', name: 'Active', slug: 'active', ownStatus: 'ACTIVE', suspendedByOrgId: null },
  { id: 'kidNotOwned', name: 'Not owned', slug: 'not-owned', ownStatus: 'ACTIVE', suspendedByOrgId: null },
];

beforeEach(() => {
  jest.clearAllMocks();
  effective.clear();
  for (const o of ORGS) effective.set(o.id, o.ownStatus);
  db.organization.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
    ORGS.filter((o) => where.id.in.includes(o.id)));
  db.organization.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const o = ORGS.find((x) => x.id === where.id);
    if (!o) return null;
    const { suspendedByOrgId: _held, ...selected } = o; // the route's select leaves it out
    return { ...selected, partyAffiliation: null, canCreateChildren: false, setupCompletedAt: null, customDomain: null, _count: { members: 1, websites: 0 } };
  });
  db.organizationOwnership.findMany.mockImplementation(async ({ where }: { where: { childOrgId: { in: string[] } } }) =>
    where.childOrgId.in.filter((id) => id !== 'kidNotOwned').map((childOrgId) => ({ childOrgId })));
});

describe('describeStanding', () => {
  const child = (ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED', suspendedByOrgId: string | null) =>
    ({ id: 'c', name: 'C', slug: 'c', ownStatus, suspendedByOrgId });

  it('says who made a suspension, and refuses Reactivate in the server’s own words', () => {
    expect(describeStanding(child('SUSPENDED', 'parentA'), 'SUSPENDED', 'parentA', true))
      .toMatchObject({ suspendedBy: 'you', reactivateRefusal: null });
    const platform = describeStanding(child('SUSPENDED', null), 'SUSPENDED', 'parentA', true);
    expect(platform).toMatchObject({ suspendedBy: 'campaign-sites' });
    expect(platform.reactivateRefusal).toBe(reactivationRefusal(child('SUSPENDED', null), 'parentA'));
    const other = describeStanding(child('DEACTIVATED', 'parentB'), 'DEACTIVATED', 'parentA', true);
    expect(other).toMatchObject({ suspendedBy: 'another-organization' });
    expect(other.reactivateRefusal).toMatch(/Another owner/);
  });

  it('this organization’s own suspension, while it is itself held: the reactivate route’s refusal', () => {
    expect(describeStanding(child('SUSPENDED', 'parentA'), 'SUSPENDED', 'parentA', true, true))
      .toMatchObject({ suspendedBy: 'you', reactivateRefusal: VIEWER_HELD_REFUSAL });
    // Deactivated by this organization: Reactivate is offered (governance reactivates any own decision).
    expect(describeStanding(child('DEACTIVATED', 'parentA'), 'DEACTIVATED', 'parentA', true))
      .toMatchObject({ suspendedBy: 'you', reactivateRefusal: null });
  });

  it('an active child has nothing to lift', () => {
    expect(describeStanding(child('ACTIVE', null), 'SUSPENDED', 'parentA', true))
      .toMatchObject({ suspendedBy: null, reactivateRefusal: null, effectiveStatus: 'SUSPENDED' });
  });

  it('never names the other organization', () => {
    expect(JSON.stringify(describeStanding(child('SUSPENDED', 'parentB'), 'SUSPENDED', 'parentA', true))).not.toContain('parentB');
  });
});

describe('childStandings', () => {
  it('reads the children and this organization’s active ownerships, and leaves out what it can’t find', async () => {
    const got = await childStandings('parentA', ['kidMine', 'kidNotOwned', 'gone']);
    expect([...got.keys()].sort()).toEqual(['kidMine', 'kidNotOwned']);
    expect(got.get('kidMine')).toMatchObject({ isOwner: true, suspendedBy: 'you' });
    expect(got.get('kidNotOwned')).toMatchObject({ isOwner: false });
    expect(db.organizationOwnership.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ parentOrgId: 'parentA', status: 'ACTIVE' }),
    }));
    expect(db.organization.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ deletedAt: null }),
    }));
  });

  it('asks nothing for no children', async () => {
    expect((await childStandings('parentA', [])).size).toBe(0);
    expect(db.organization.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/tenant/:orgId/hierarchy', () => {
  it('gives each direct child its effective status and what this organization may do', async () => {
    effective.set('kidActive', 'SUSPENDED'); // held from above
    const res = await hierarchy(new NextRequest('https://web.test/api/tenant/parentA/hierarchy'), { params: { orgId: 'parentA' } });
    expect(res.status).toBe(200);
    const { directChildren } = await res.json();
    const byId = Object.fromEntries(directChildren.map((c: { id: string }) => [c.id, c]));
    expect(byId.kidMine).toMatchObject({ isOwner: true, suspendedBy: 'you', reactivateRefusal: null, effectiveStatus: 'SUSPENDED' });
    expect(byId.kidPlatform).toMatchObject({ isOwner: true, suspendedBy: 'campaign-sites', reactivateRefusal: expect.stringMatching(/only Campaign Sites/) });
    expect(byId.kidOther).toMatchObject({ suspendedBy: 'another-organization', reactivateRefusal: expect.stringMatching(/Another owner/) });
    expect(byId.kidActive).toMatchObject({ ownStatus: 'ACTIVE', effectiveStatus: 'SUSPENDED', suspendedBy: null });
    expect(byId.kidNotOwned).toMatchObject({ isOwner: false });
    expect(JSON.stringify(directChildren)).not.toContain('suspendedByOrgId');
    // Children's effective statuses come from the tree, not read again one by one.
    expect((getEffectiveStatus as jest.Mock).mock.calls.map((c) => c[0])).toEqual(['parentA']);
  });

  it('a member who isn’t an admin sees statuses, not who made a suspension or what may be done', async () => {
    (verifyOrgAdmin as jest.Mock).mockResolvedValueOnce(null);
    effective.set('kidActive', 'SUSPENDED');
    const res = await hierarchy(new NextRequest('https://web.test/api/tenant/parentA/hierarchy'), { params: { orgId: 'parentA' } });
    const { directChildren } = await res.json();
    for (const c of directChildren) expect(c).toMatchObject({ isOwner: false, suspendedBy: null, reactivateRefusal: null });
    expect(directChildren.find((c: { id: string }) => c.id === 'kidActive').effectiveStatus).toBe('SUSPENDED');
    expect(db.organizationOwnership.findMany).not.toHaveBeenCalled();
  });

  it('this organization held from above: its own suspension can’t be lifted yet', async () => {
    effective.set('parentA', 'SUSPENDED');
    const res = await hierarchy(new NextRequest('https://web.test/api/tenant/parentA/hierarchy'), { params: { orgId: 'parentA' } });
    const { directChildren } = await res.json();
    expect(directChildren.find((c: { id: string }) => c.id === 'kidMine').reactivateRefusal).toBe(VIEWER_HELD_REFUSAL);
  });
});

describe('GET /api/tenant/:orgId/cross-access/:targetOrgId', () => {
  it('an ancestor admin gets the child’s standing', async () => {
    const res = await crossAccess(new NextRequest('https://web.test/x'), { params: { orgId: 'parentA', targetOrgId: 'kidPlatform' } });
    const body = await res.json();
    expect(body).toMatchObject({ hasAccess: true, relationship: 'ancestor' });
    expect(body.standing).toMatchObject({ id: 'kidPlatform', name: 'Platform', isOwner: true, suspendedBy: 'campaign-sites' });
  });

  it('no standing when looking up the tree', async () => {
    const res = await crossAccess(new NextRequest('https://web.test/x'), { params: { orgId: 'kidMine', targetOrgId: 'parentA' } });
    const body = await res.json();
    expect(body.relationship).toBe('descendant');
    expect(body).not.toHaveProperty('standing');
  });
});
