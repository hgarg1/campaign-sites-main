/**
 * @jest-environment node
 *
 * SEO-27: a campaign may list its site in the examples gallery and carry a
 * footer credit. Both are its choice, off by default, and never a test site's.
 */
const db = { website: { update: jest.fn(), findMany: jest.fn() } };
const revalidateSite = jest.fn(async () => true);
const revalidatePath = jest.fn();
const access = { ok: true, userId: 'u1', website: { id: 'w1', testSite: false, showcaseConsentAt: null as Date | null, footerCredit: false } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn(async () => access) }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: (...a: unknown[]) => revalidateSite(...(a as [])) }));
jest.mock('next/cache', () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));

import { NextRequest } from 'next/server';
import { GET, PUT } from '@/app/api/tenant/[orgId]/websites/[websiteId]/showcase/route';
import { getShowcaseSites } from '@/lib/public-content';

const put = (body: unknown) => PUT(new NextRequest('https://web.test/x', { method: 'PUT', body: JSON.stringify(body) }), { params: { orgId: 'o1', websiteId: 'w1' } });

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(access.website, { testSite: false, showcaseConsentAt: null, footerCredit: false });
  db.website.update.mockResolvedValue({ slug: 'jordan', liveReleaseId: 'r1', domains: [] });
});

describe('the showcase choices', () => {
  it('start off', async () => {
    expect(await (await GET(new NextRequest('https://web.test/x'), { params: { orgId: 'o1', websiteId: 'w1' } })).json()).toEqual({ gallery: false, credit: false, testSite: false });
  });

  it('record who agreed to the gallery and when, and refresh the gallery', async () => {
    expect((await put({ gallery: true, credit: false })).status).toBe(200);
    const data = db.website.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ showcaseConsentBy: 'u1', footerCredit: false });
    expect(data.showcaseConsentAt).toBeInstanceOf(Date);
    expect(revalidatePath).toHaveBeenCalledWith('/examples');
    expect(revalidateSite).not.toHaveBeenCalled();
  });

  it('clear the consent when withdrawn, and refresh the live site when the credit changes', async () => {
    access.website.showcaseConsentAt = new Date('2026-12-01');
    await put({ gallery: false, credit: true });
    expect(db.website.update.mock.calls[0][0].data).toEqual({ showcaseConsentAt: null, showcaseConsentBy: null, footerCredit: true });
    expect(revalidateSite).toHaveBeenCalledWith({ slug: 'jordan', hostnames: [] }, { immediate: true });
  });

  it('are refused for a test site, and need both values', async () => {
    access.website.testSite = true;
    expect((await put({ gallery: true, credit: false })).status).toBe(409);
    expect((await put({ gallery: 'yes' })).status).toBe(422);
    expect(db.website.update).not.toHaveBeenCalled();
  });
});

describe('the gallery', () => {
  it('lists only consenting, live, confirmed, real sites, at their main address', async () => {
    db.website.findMany.mockResolvedValue([
      { slug: 'jordan', liveRelease: { id: 'r1', spec: { site: { name: 'Jordan Avery', office: 'City Council', jurisdiction: 'Harbor City' } } }, domains: [{ hostname: 'jordanavery.com' }] },
      { slug: 'sam', liveRelease: { id: 'r2', spec: { site: { name: 'Sam Lee', office: 'Mayor' } } }, domains: [] },
    ]);
    const sites = await getShowcaseSites();
    expect(db.website.findMany.mock.calls[0][0].where).toEqual({
      showcaseConsentAt: { not: null },
      mode: 'NORMAL',
      testSite: false,
      identityConfirmedAt: { not: null },
      liveReleaseId: { not: null },
    });
    expect(sites[0]).toEqual({ name: 'Jordan Avery', office: 'City Council', jurisdiction: 'Harbor City', url: 'https://jordanavery.com/', image: 'https://jordanavery.com/cs-og/r1/home.png' });
    expect(sites[1].url).toMatch(/^https:\/\/sam\./);
  });
});
