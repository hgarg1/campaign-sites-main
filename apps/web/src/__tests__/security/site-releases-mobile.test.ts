/**
 * @jest-environment node
 *
 * MOB-14: the release history tells the caller whether they may publish, by
 * the same check the publish route makes, so the app shows Publish only to
 * those it would work for.
 */
import { NextRequest, NextResponse } from 'next/server';

jest.mock('@/lib/database', () => ({ prisma: { siteRelease: { findMany: jest.fn() } } }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/lib/release-approvals', () => ({ canApprove: jest.fn() }));
jest.mock('@/lib/addition-mobile', () => ({ additionsForReleases: jest.fn(async () => new Map()) }));
jest.mock('@campaignsites/provisioning-core', () => ({
  createRelease: jest.fn(),
  releaseSummary: (r: { id: string; status: string }) => ({ id: r.id, status: r.status }),
}));

import { GET } from '@/app/api/tenant/[orgId]/websites/[websiteId]/releases/route';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { canApprove } from '@/lib/release-approvals';
import { additionsForReleases } from '@/lib/addition-mobile';

const access = authorizeWebsiteRequest as jest.Mock;
const call = () => GET(new NextRequest('http://localhost/api/tenant/o1/websites/w1/releases'), { params: { orgId: 'o1', websiteId: 'w1' } });
const denied = { ok: false, response: NextResponse.json({ error: 'Your role does not allow this action' }, { status: 403 }) };

beforeEach(() => {
  jest.clearAllMocks();
  (prisma.siteRelease.findMany as jest.Mock).mockResolvedValue([{ id: 'r2', status: 'READY', approval: null }]);
  (canApprove as jest.Mock).mockResolvedValue(false);
});

describe('MOB-14 release history: canPublish', () => {
  it('is true only when the publish check passes, for this site', async () => {
    access.mockImplementation(async (req: { permission: { action: string } }) =>
      req.permission.action === 'read' ? { ok: true, userId: 'u1', website: { id: 'w1', liveReleaseId: 'r1' } } : denied,
    );
    const body = await (await call()).json();
    expect(body).toMatchObject({ liveReleaseId: 'r1', canApprove: false, canPublish: false, releases: [{ id: 'r2', status: 'READY', approval: null }] });
    expect(access).toHaveBeenCalledWith({ orgId: 'o1', websiteId: 'w1', permission: { resource: 'websites', action: 'publish' } });

    access.mockResolvedValue({ ok: true, userId: 'u1', website: { id: 'w1', liveReleaseId: 'r1' } });
    expect((await (await call()).json()).canPublish).toBe(true);
  });

  it('still refuses someone who cannot read the site', async () => {
    access.mockResolvedValue(denied);
    expect((await call()).status).toBe(403);
    expect(prisma.siteRelease.findMany).not.toHaveBeenCalled();
  });
});

describe('ADD-16 release history: site additions', () => {
  it('an addition release carries its request as the caller may see it; others carry none', async () => {
    access.mockResolvedValue({ ok: true, userId: 'u1', website: { id: 'w1', liveReleaseId: 'r1' } });
    (prisma.siteRelease.findMany as jest.Mock).mockResolvedValue([
      { id: 'ra', status: 'READY', origin: 'ADDITION', approval: { status: 'PENDING' } },
      { id: 'r1', status: 'LIVE', origin: 'RUN', approval: null },
    ]);
    const mine = { id: 'add1', title: 'Rides', status: 'AWAITING_APPROVAL', requestedBy: 'Bo', mine: false, canDecide: true, stale: false, flagged: false };
    (additionsForReleases as jest.Mock).mockResolvedValue(new Map([['ra', mine]]));
    const body = await (await call()).json();
    expect(additionsForReleases).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'o1', websiteId: 'w1', userId: 'u1', liveReleaseId: 'r1' }));
    expect(body.releases[0].addition).toEqual(mine);
    expect(body.releases[1].addition).toBeNull();
  });
});
