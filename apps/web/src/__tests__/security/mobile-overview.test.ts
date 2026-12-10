/**
 * @jest-environment node
 *
 * MOB-10: the app's campaign overview. Who sees it, who sees the sites, who
 * may vote, and what a site and a failed build look like to the app.
 */
import { NextRequest, NextResponse } from 'next/server';

jest.mock('@/lib/database', () => ({
  prisma: {
    organization: { findUnique: jest.fn() },
    website: { findMany: jest.fn() },
    siteRelease: { findMany: jest.fn() },
    organizationOwnership: { findMany: jest.fn() },
    governanceProposal: { findMany: jest.fn() },
  },
}));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/lib/tenant-theme-server', () => ({ resolveEffectiveTheme: jest.fn(async () => ({ primaryColor: '#1d4ed8', logoUrl: null })) }));
jest.mock('@/lib/build-notifications', () => ({ platformDomain: () => 'campaign-sites.com' }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ getAuthUserId: jest.fn(), verifyOrgAccess: jest.fn(), verifyOrgAdmin: jest.fn() }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));
jest.mock('@/lib/release-approvals', () => ({ canApprove: jest.fn() }));
jest.mock('@/lib/addition-mobile', () => ({ additionWaits: jest.fn(async () => new Map()) }));
jest.mock('@campaignsites/provisioning-core', () => ({
  verificationBlocks: (v: { ok?: boolean } | null) => (v && v.ok === false ? ['Broken link'] : null),
}));

import { GET } from '@/app/api/tenant/[orgId]/mobile/overview/route';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { getAuthUserId, verifyOrgAccess, verifyOrgAdmin } from '@/app/api/tenant/auth-utils';
import { canApprove } from '@/lib/release-approvals';
import { additionWaits } from '@/lib/addition-mobile';

const db = prisma as unknown as {
  organization: { findUnique: jest.Mock };
  website: { findMany: jest.Mock };
  siteRelease: { findMany: jest.Mock };
  organizationOwnership: { findMany: jest.Mock };
  governanceProposal: { findMany: jest.Mock };
};
const call = () => GET(new NextRequest('http://localhost/api/tenant/o1/mobile/overview'), { params: { orgId: 'o1' } });
const updatedAt = new Date('2026-12-01T10:00:00Z');

function site(over: Record<string, unknown>) {
  return { id: 'w1', name: 'Main site', slug: 'jane', status: 'PUBLISHED', mode: 'NORMAL', liveReleaseId: 'r1', updatedAt, domains: [], buildJobs: [], ...over };
}

beforeEach(() => {
  jest.clearAllMocks();
  (getAuthUserId as jest.Mock).mockResolvedValue('u1');
  (verifyOrgAccess as jest.Mock).mockResolvedValue({ hasAccess: true, role: 'MEMBER', source: 'direct' });
  (verifyOrgAdmin as jest.Mock).mockResolvedValue(null);
  (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: true, userId: 'u1' });
  db.organization.findUnique.mockResolvedValue({ id: 'o1', name: 'Jane for Senate' });
  db.website.findMany.mockResolvedValue([]);
  db.siteRelease.findMany.mockResolvedValue([]);
  (canApprove as jest.Mock).mockResolvedValue(false);
  db.organizationOwnership.findMany.mockResolvedValue([]);
  db.governanceProposal.findMany.mockResolvedValue([]);
});

describe('MOB-10 mobile overview', () => {
  it('refuses the signed-out and people outside the campaign', async () => {
    (getAuthUserId as jest.Mock).mockResolvedValueOnce(null);
    expect((await call()).status).toBe(401);
    (verifyOrgAccess as jest.Mock).mockResolvedValueOnce(null);
    expect((await call()).status).toBe(403);
    expect(db.website.findMany).not.toHaveBeenCalled();
  });

  it('lists sites only for a role that may read them', async () => {
    (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    const body = await (await call()).json();
    expect(body.sites).toBeNull();
    expect(db.website.findMany).not.toHaveBeenCalled();
    expect((authorizeWebsiteRequest as jest.Mock).mock.calls[0][0]).toEqual({ orgId: 'o1', permission: { resource: 'websites', action: 'read' } });
  });

  it('describes each site: live, its address, and only a failed build’s first line', async () => {
    db.website.findMany.mockResolvedValue([
      site({ domains: [{ hostname: 'janeforsenate.org' }] }),
      site({ id: 'w2', name: 'Draft', liveReleaseId: null, status: 'DRAFT' }),
      site({ id: 'w3', name: 'Paused', mode: 'MAINTENANCE' }),
      site({
        id: 'w4',
        status: 'FAILED',
        buildJobs: [{ error: '\n  Audit found 2 problems: missing alt text\n    at stack (/var/task/x.js:1)', completedAt: updatedAt, createdAt: updatedAt }],
      }),
      site({ id: 'w5', status: 'FAILED', buildJobs: [{ error: 'x'.repeat(500), completedAt: null, createdAt: updatedAt }] }),
    ]);
    const { sites } = await (await call()).json();
    expect(sites[0]).toMatchObject({ live: true, url: 'https://janeforsenate.org', lastFailure: null });
    expect(sites[1]).toMatchObject({ live: false, url: 'https://jane.campaign-sites.com' });
    expect(sites[2].live).toBe(false);
    expect(sites[3].lastFailure).toEqual({ at: updatedAt.toISOString(), message: 'Audit found 2 problems: missing alt text' });
    expect(sites[3].live).toBe(true);
    expect(sites[4].lastFailure.message).toHaveLength(300);
    // Archived sites stay out, and the list is bounded.
    expect(db.website.findMany.mock.calls[0][0]).toMatchObject({ where: { organizationId: 'o1', archivedAt: null }, take: 50 });
    // No site content leaves the server.
    expect(Object.keys(db.website.findMany.mock.calls[0][0].select)).not.toEqual(expect.arrayContaining(['pages', 'content', 'brief']));
  });

  it('counts open proposals this campaign has not voted on, and says whether this person can vote', async () => {
    db.organizationOwnership.findMany.mockResolvedValue([{ childOrgId: 'c1' }]);
    db.governanceProposal.findMany.mockResolvedValue([{ votes: [] }, { votes: [{ voterOrgId: 'o1' }] }, { votes: [{ voterOrgId: 'o2' }] }]);
    let body = await (await call()).json();
    expect(body.votes).toEqual({ pending: 2, canVote: false });
    expect(db.governanceProposal.findMany.mock.calls[0][0].where).toMatchObject({ childOrgId: { in: ['c1'] }, status: 'PENDING_VOTES' });

    (verifyOrgAdmin as jest.Mock).mockResolvedValue({ hasAccess: true, role: 'ADMIN' });
    body = await (await call()).json();
    expect(body.votes.canVote).toBe(true);
    expect(verifyOrgAdmin).toHaveBeenCalledWith('u1', 'o1');
  });

  it('returns the campaign and its colour, and hides internals when something breaks', async () => {
    const body = await (await call()).json();
    expect(body.organization).toEqual({ id: 'o1', name: 'Jane for Senate', role: 'MEMBER' });
    expect(body.theme).toEqual({ primaryColor: '#1d4ed8', logoUrl: null });

    db.website.findMany.mockRejectedValue(new Error('connection refused at 10.0.0.4'));
    const res = await call();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('10.0.0.4');
  });
  it('MOB-14: flags a version waiting on this person, and only on someone who may act on it', async () => {
    const at = (d: string) => new Date(`2026-12-0${d}T10:00:00Z`);
    db.website.findMany.mockResolvedValue([
      site({ id: 'w1', liveReleaseId: 'live1' }),
      site({ id: 'w2', liveReleaseId: 'live2' }),
      site({ id: 'w3', liveReleaseId: 'live3' }),
      site({ id: 'w4', liveReleaseId: null, mode: 'NORMAL' }),
    ]);
    db.siteRelease.findMany.mockImplementation(async ({ where }: { where: { status?: string } }) =>
      where.status === 'READY'
        ? [
            { websiteId: 'w1', createdAt: at('5'), verification: null, approval: { status: 'PENDING' } },
            { websiteId: 'w2', createdAt: at('5'), verification: null, approval: null },
            { websiteId: 'w3', createdAt: at('1'), verification: null, approval: null }, // older than the live one
            { websiteId: 'w4', createdAt: at('5'), verification: { ok: false }, approval: null }, // failed verification
          ]
        : [
            { websiteId: 'w1', createdAt: at('2') },
            { websiteId: 'w2', createdAt: at('2') },
            { websiteId: 'w3', createdAt: at('2') },
          ],
    );
    (canApprove as jest.Mock).mockResolvedValue(true);
    let sites = (await (await call()).json()).sites;
    expect(sites.map((s: { waiting: unknown }) => s.waiting)).toEqual(['approval', 'publish', null, null]);
    expect(authorizeWebsiteRequest).toHaveBeenCalledWith({ orgId: 'o1', permission: { resource: 'websites', action: 'publish' } });

    // A member who may neither publish nor approve sees no flags, and nothing is looked up.
    (authorizeWebsiteRequest as jest.Mock).mockImplementation(async (req: { permission: { action: string } }) =>
      req.permission.action === 'read' ? { ok: true, userId: 'u1' } : { ok: false, response: NextResponse.json({}, { status: 403 }) },
    );
    (canApprove as jest.Mock).mockResolvedValue(false);
    db.siteRelease.findMany.mockClear();
    sites = (await (await call()).json()).sites;
    expect(sites.map((s: { waiting: unknown }) => s.waiting)).toEqual([null, null, null, null]);
    expect(db.siteRelease.findMany).not.toHaveBeenCalled();
  });
});

describe('ADD-16 overview: site additions', () => {
  it('a site whose addition waits on this person is flagged, an approval ahead of a publish', async () => {
    (canApprove as jest.Mock).mockResolvedValue(true);
    db.website.findMany.mockResolvedValue([site({}), site({ id: 'w2' })]);
    // w2 has an ordinary version ready to publish, and an addition this person may decide on.
    db.siteRelease.findMany.mockImplementation(async ({ where }: { where: { status?: string } }) =>
      where.status === 'READY' ? [{ websiteId: 'w2', createdAt: new Date('2026-12-05T10:00:00Z'), verification: { ok: true }, approval: null }] : [{ websiteId: 'w2', createdAt: updatedAt }],
    );
    (additionWaits as jest.Mock).mockResolvedValue(new Map([['w1', 'publish'], ['w2', 'approval']]));
    const body = await (await call()).json();
    expect(additionWaits).toHaveBeenCalledWith('o1', 'u1', expect.any(Array), { canPublish: true, canApprove: true });
    expect(body.sites.map((s: { id: string; waiting: string | null }) => [s.id, s.waiting])).toEqual([['w1', 'publish'], ['w2', 'approval']]);
  });
});
