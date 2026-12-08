/**
 * @jest-environment node
 *
 * The admin website page's links: the live address comes from the live release,
 * the site's mode and its domains (not the legacy `domain` column), and preview
 * links need the `websites:preview` claim, an org policy that allows them and a
 * justification, and are audited without the token.
 */
import { NextRequest, NextResponse } from 'next/server';

const db = {
  website: { findUnique: jest.fn() },
  siteRelease: { findFirst: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/system-policy', () => ({ checkSystemPolicy: jest.fn() }));
jest.mock('@/lib/org-policy', () => ({ checkOrgPolicy: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ rendererSecret: () => 's'.repeat(40) }));

import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { checkSystemPolicy } from '@/lib/system-policy';
import { checkOrgPolicy } from '@/lib/org-policy';
import { verifyPreviewToken } from '@/lib/preview-token';
import { GET as getLinks } from '@/app/api/admin/websites/[id]/links/route';
import { POST as postPreview } from '@/app/api/admin/websites/[id]/preview/route';

const auth = requireAdmin as jest.Mock;
const audit = logSystemAdminAction as jest.Mock;
const sysPolicy = checkSystemPolicy as jest.Mock;
const orgPolicy = checkOrgPolicy as jest.Mock;

const liveCreated = new Date('2026-12-01T10:00:00Z');
const site = {
  id: 'w1',
  name: 'Jordan for Council',
  slug: 'jordan',
  mode: 'NORMAL',
  organizationId: 'o1',
  liveReleaseId: 'rlive0000000000000000001',
  liveRelease: { createdAt: liveCreated, publishedAt: liveCreated },
  domains: [] as Array<{ hostname: string; isPrimary: boolean }>,
};
const ready = { id: 'rready000000000000000001', createdAt: new Date('2026-12-05T10:00:00Z'), verifiedAt: new Date(), approval: null };
const ctx = { params: { id: 'w1' } };
const links = async () => (await getLinks(new NextRequest('https://web.test/x'), ctx)).json();
const preview = (body: unknown) => postPreview(new NextRequest('https://web.test/x', { method: 'POST', body: JSON.stringify(body) }), ctx);

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.PLATFORM_DOMAIN;
  auth.mockResolvedValue({ ok: true, userId: 'admin1' });
  db.website.findUnique.mockResolvedValue(site);
  db.siteRelease.findFirst.mockResolvedValue(ready);
  sysPolicy.mockResolvedValue({ allowed: true });
  orgPolicy.mockResolvedValue({ allowed: true });
});

describe('live address', () => {
  it('is the platform subdomain for a live site with no custom domain', async () => {
    expect((await links()).live).toEqual({
      state: 'live',
      url: 'https://jordan.campaign-sites.com',
      platformUrl: 'https://jordan.campaign-sites.com',
      releaseId: site.liveReleaseId,
      publishedAt: liveCreated.toISOString(),
    });
    expect(auth).toHaveBeenCalledWith('system_admin_portal:websites:read');
  });

  it('prefers the primary active domain and keeps the platform address', async () => {
    db.website.findUnique.mockResolvedValue({ ...site, domains: [{ hostname: 'other.org', isPrimary: false }, { hostname: 'jordanforcouncil.com', isPrimary: true }] });
    expect((await links()).live).toMatchObject({ url: 'https://jordanforcouncil.com', platformUrl: 'https://jordan.campaign-sites.com' });
  });

  it('gives no address for a site that was never published, or is suspended', async () => {
    db.website.findUnique.mockResolvedValue({ ...site, liveReleaseId: null, liveRelease: null });
    expect((await links()).live).toMatchObject({ state: 'not_published', url: null });
    db.website.findUnique.mockResolvedValue({ ...site, mode: 'SUSPENDED' });
    expect((await links()).live).toMatchObject({ state: 'suspended', url: null });
    db.website.findUnique.mockResolvedValue({ ...site, mode: 'MAINTENANCE' });
    expect((await links()).live).toMatchObject({ state: 'maintenance', url: 'https://jordan.campaign-sites.com' });
  });
});

describe('preview target', () => {
  it('is the newest READY release built after the live one', async () => {
    expect((await links()).preview).toEqual({ releaseId: ready.id, createdAt: ready.createdAt.toISOString(), verified: true, approval: null });
    expect(db.siteRelease.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { websiteId: 'w1', status: 'READY', createdAt: { gt: liveCreated } }, orderBy: { createdAt: 'desc' } }),
    );
  });

  it('is any READY release for a site that has never been live', async () => {
    db.website.findUnique.mockResolvedValue({ ...site, liveReleaseId: null, liveRelease: null });
    await links();
    expect(db.siteRelease.findFirst.mock.calls[0][0].where).toEqual({ websiteId: 'w1', status: 'READY' });
  });
});

describe('issuing a preview link', () => {
  it('needs the websites:preview claim', async () => {
    auth.mockResolvedValue({ ok: false, error: NextResponse.json({}, { status: 403 }) });
    expect((await preview({ justification: 'QA' })).status).toBe(403);
    expect(auth).toHaveBeenCalledWith('system_admin_portal:websites:preview');
    expect(db.website.findUnique).not.toHaveBeenCalled();
  });

  it('needs a justification', async () => {
    expect((await preview({})).status).toBe(400);
    expect((await preview({ justification: '   ' })).status).toBe(400);
    expect((await preview({ justification: 'x'.repeat(501) })).status).toBe(400);
  });

  it('issues a signed link for the target release and audits it without the token', async () => {
    const res = await preview({ justification: 'Checking the donate page before approval' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.releaseId).toBe(ready.id);
    const url = new URL(body.url);
    expect(url.host).toBe(`${ready.id}.preview.campaign-sites.com`);
    expect(verifyPreviewToken(url.searchParams.get('token')!, ready.id)).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'WEBSITE_PREVIEW_LINK_ISSUED',
        resourceId: 'w1',
        performedBy: 'admin1',
        justification: 'Checking the donate page before approval',
        status: 'success',
        changes: { releaseId: ready.id, expiresAt: body.expiresAt },
      }),
    );
    expect(JSON.stringify(audit.mock.calls)).not.toContain(url.searchParams.get('token'));
  });

  it('is refused, and audited, when a system policy denies websites:preview', async () => {
    sysPolicy.mockResolvedValue({ allowed: false, reason: 'denied by system policy "Locked down"' });
    const res = await preview({ justification: 'QA' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain('Locked down');
    expect(sysPolicy).toHaveBeenCalledWith('o1', 'websites', 'preview');
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_PREVIEW_LINK_DENIED', status: 'failure' }));
    expect(db.siteRelease.findFirst).not.toHaveBeenCalled();
  });

  it('is refused when a parent org denies it, or the policy engine cannot be read', async () => {
    orgPolicy.mockResolvedValue({ allowed: false, reason: 'websites.preview is restricted' });
    expect((await preview({ justification: 'QA' })).status).toBe(403);
    orgPolicy.mockResolvedValue({ allowed: true });
    sysPolicy.mockRejectedValue(new Error('redis down'));
    const res = await preview({ justification: 'QA' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('The policy engine could not be read');
  });

  it('answers 409 when nothing is waiting to be published', async () => {
    db.siteRelease.findFirst.mockResolvedValue(null);
    expect((await preview({ justification: 'QA' })).status).toBe(409);
  });

  it('answers 404 for an unknown site', async () => {
    db.website.findUnique.mockResolvedValue(null);
    expect((await preview({ justification: 'QA' })).status).toBe(404);
    expect((await getLinks(new NextRequest('https://web.test/x'), ctx)).status).toBe(404);
  });

  it('reports the policy on the links endpoint so the page can say why the button is missing', async () => {
    sysPolicy.mockResolvedValue({ allowed: false, reason: 'nope' });
    expect((await links()).previewPolicy).toEqual({ allowed: false, reason: 'nope' });
  });
});
