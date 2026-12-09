/**
 * @jest-environment node
 *
 * PW-303: the renderer serves a custom domain only while it is ACTIVE. Every
 * other state (awaiting DNS, verifying, misconfigured, conflict, removing)
 * answers "no such site", the same as an unknown host.
 */
const db = {
  siteDomain: { findUnique: jest.fn() },
  website: { findUnique: jest.fn() },
  pageRedirect: { findMany: jest.fn(async () => []) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@campaignsites/provisioning-core', () => ({
  rendererSecret: () => 'x'.repeat(32),
  hasRendererAuth: () => true,
  upgradeStoredSpec: (s: unknown) => s,
}));

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/render/site/route';
import { findLiveSite } from '@/lib/render-sites';

const live = { id: 'w1', slug: 'jordan', mode: 'NORMAL', liveRelease: { id: 'r1', spec: {}, createdAt: new Date() }, domains: [] };

beforeEach(() => {
  jest.clearAllMocks();
  db.website.findUnique.mockResolvedValue(live);
});

const byHost = async () => (await GET(new NextRequest('https://web.test/api/render/site?host=janesmith.com'))).json();

describe('custom domains at the renderer', () => {
  it.each(['PENDING', 'AWAITING_DNS', 'VERIFYING', 'MISCONFIGURED', 'CONFLICT', 'REMOVING'])('a %s domain is not served', async (status) => {
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status });
    expect(await byHost()).toEqual({ found: false });
    expect(await findLiveSite({ host: 'janesmith.com' })).toBeNull();
    expect(db.website.findUnique).not.toHaveBeenCalled();
  });

  it('an ACTIVE domain is', async () => {
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'ACTIVE' });
    expect(await byHost()).toMatchObject({ found: true, websiteId: 'w1' });
    expect(await findLiveSite({ host: 'janesmith.com' })).toMatchObject({ id: 'w1' });
  });
});

describe('what the renderer gets in each mode (SEO-8)', () => {
  const bySlug = async () => (await GET(new NextRequest('https://web.test/api/render/site?slug=jordan'))).json();

  it.each(['NORMAL', 'ARCHIVED'])('a %s site comes with its release, so its pages stay readable', async (mode) => {
    db.website.findUnique.mockResolvedValue({ ...live, mode });
    expect(await bySlug()).toMatchObject({ found: true, mode, release: { id: 'r1' } });
  });

  it.each(['MAINTENANCE', 'SUSPENDED'])('a %s site comes without content', async (mode) => {
    db.website.findUnique.mockResolvedValue({ ...live, mode });
    expect(await bySlug()).toMatchObject({ found: true, mode, release: null, redirects: {} });
  });
});
