/**
 * @jest-environment node
 *
 * SEO-15: a campaign pastes its Search Console or Bing code (or the whole meta
 * tag) and the live home page carries it at once.
 */
const db = { website: { findUnique: jest.fn(), update: jest.fn() } };
const revalidateSite = jest.fn(async () => true);
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn(async () => ({ ok: true, website: { id: 'w1' } })) }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: (...a: unknown[]) => revalidateSite(...(a as [])) }));

import { NextRequest } from 'next/server';
import { parseVerification } from '@/lib/search-verification';
import { PUT } from '@/app/api/tenant/[orgId]/websites/[websiteId]/search-verification/route';

const CODE = 'aBcD_1234-efGH5678ijkl';

describe('parseVerification', () => {
  it('takes the code, or the code out of a pasted tag', () => {
    expect(parseVerification(CODE)).toBe(CODE);
    expect(parseVerification(`<meta name="google-site-verification" content="${CODE}" />`)).toBe(CODE);
    expect(parseVerification(`<meta name='msvalidate.01' content='${CODE}'>`)).toBe(CODE);
    expect(parseVerification('  ')).toBeNull();
    expect(parseVerification(undefined)).toBeNull();
  });

  it('refuses anything that could break out of the tag', () => {
    expect(parseVerification('"><script>alert(1)</script>')).toBeUndefined();
    expect(parseVerification('short')).toBeUndefined();
    expect(parseVerification(42)).toBeUndefined();
  });
});

describe('PUT search-verification', () => {
  const put = (body: unknown) => PUT(new NextRequest('https://web.test/x', { method: 'PUT', body: JSON.stringify(body) }), { params: { orgId: 'o1', websiteId: 'w1' } });

  it('saves and refreshes the live site', async () => {
    db.website.update.mockResolvedValue({ slug: 'jordan', liveReleaseId: 'r1', domains: [{ hostname: 'jordanforcouncil.com' }] });
    const res = await put({ google: `<meta name="google-site-verification" content="${CODE}">`, bing: '' });
    expect(res.status).toBe(200);
    expect(db.website.update).toHaveBeenCalledWith(expect.objectContaining({ data: { googleVerification: CODE, bingVerification: null } }));
    expect(revalidateSite).toHaveBeenCalledWith({ slug: 'jordan', hostnames: ['jordanforcouncil.com'] }, { immediate: true });
    expect((await put({ google: 'nope' })).status).toBe(422);
  });
});
