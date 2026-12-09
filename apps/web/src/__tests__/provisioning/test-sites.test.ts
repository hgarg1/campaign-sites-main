/**
 * @jest-environment node
 *
 * PW-415: test sites. Only platform admins mark them, every change is
 * audited, a live site's cached pages are purged at once, the renderer is told,
 * and their forms collect nothing.
 */
import { NextRequest, NextResponse } from 'next/server';

const db = {
  website: { findUnique: jest.fn(), update: jest.fn() },
  siteDomain: { findUnique: jest.fn() },
  formSubmission: { count: jest.fn(), create: jest.fn() },
  pageRedirect: { findMany: jest.fn(async () => []) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@campaignsites/provisioning-core', () => ({
  revalidateSite: jest.fn(async () => true),
  rendererSecret: () => 'r'.repeat(40),
  hasRendererAuth: () => true,
  upgradeStoredSpec: (s: unknown) => s,
}));

import { revalidateSite } from '@campaignsites/provisioning-core';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { setTestSite } from '@/lib/test-sites';
import { GET as getFlag, PATCH as patchFlag } from '@/app/api/admin/websites/[id]/test-site/route';
import { GET as renderSite } from '@/app/api/render/site/route';
import { POST as renderForms } from '@/app/api/render/forms/route';

const auth = requireAdmin as jest.Mock;
const purge = revalidateSite as jest.Mock;
const audit = logSystemAdminAction as jest.Mock;
const site = { id: 'w1', name: 'Jordan for Council', slug: 'jordan', testSite: false, liveReleaseId: 'r1', domains: [{ hostname: 'jordanforcouncil.com' }] };
const ctx = { params: { id: 'w1' } };
const patch = (body: unknown) => patchFlag(new NextRequest('https://web.test/x', { method: 'PATCH', body: JSON.stringify(body) }), ctx);

beforeEach(() => {
  jest.clearAllMocks();
  db.website.findUnique.mockResolvedValue(site);
  db.website.update.mockResolvedValue({});
  purge.mockResolvedValue(true);
  auth.mockResolvedValue({ ok: true, userId: 'admin1' });
});

describe('setTestSite', () => {
  it('marks a live site, audits it and purges its cached pages on every host', async () => {
    expect(await setTestSite('w1', true, { userId: 'admin1', justification: 'live run' })).toEqual({ websiteId: 'w1', testSite: true, live: true, changed: true, purged: true });
    expect(db.website.update).toHaveBeenCalledWith({ where: { id: 'w1' }, data: { testSite: true } });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'WEBSITE_MARKED_TEST_SITE', resourceId: 'w1', performedBy: 'admin1', justification: 'live run', changes: { testSite: { from: false, to: true } } }),
    );
    expect(purge).toHaveBeenCalledWith({ slug: 'jordan', hostnames: ['jordanforcouncil.com'] }, { immediate: true });
  });

  it('needs no purge for a site that has never been live, and does nothing when unchanged', async () => {
    db.website.findUnique.mockResolvedValue({ ...site, liveReleaseId: null });
    expect(await setTestSite('w1', true, { userId: 'a' })).toMatchObject({ changed: true, live: false, purged: null });
    expect(purge).not.toHaveBeenCalled();
    db.website.findUnique.mockResolvedValue({ ...site, testSite: true });
    expect(await setTestSite('w1', true, { userId: 'a' })).toMatchObject({ changed: false });
    expect(db.website.update).toHaveBeenCalledTimes(1);
  });

  it('reports a failed purge rather than failing the change', async () => {
    purge.mockResolvedValue(false);
    db.website.findUnique.mockResolvedValue({ ...site, testSite: true });
    expect(await setTestSite('w1', false, { userId: 'a' })).toMatchObject({ changed: true, purged: false, testSite: false });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_UNMARKED_TEST_SITE' }));
  });
});

describe('the admin route', () => {
  it('needs websites:read to look and websites:write to change', async () => {
    auth.mockResolvedValue({ ok: false, error: NextResponse.json({}, { status: 403 }) });
    expect((await getFlag(new NextRequest('https://web.test/x'), ctx)).status).toBe(403);
    expect(auth).toHaveBeenLastCalledWith('system_admin_portal:websites:read');
    expect((await patch({ testSite: true })).status).toBe(403);
    expect(auth).toHaveBeenLastCalledWith('system_admin_portal:websites:write');
    expect(db.website.update).not.toHaveBeenCalled();
  });

  it('reads and sets the flag', async () => {
    expect(await (await getFlag(new NextRequest('https://web.test/x'), ctx)).json()).toEqual({ websiteId: 'w1', testSite: false, live: true });
    const res = await patch({ testSite: true, justification: 'x'.repeat(900) });
    expect(res.status).toBe(200);
    expect(audit.mock.calls[0][0].justification).toHaveLength(500);
  });

  it('refuses a body without a boolean, and an unknown site', async () => {
    expect((await patch({ testSite: 'yes' })).status).toBe(400);
    db.website.findUnique.mockResolvedValue(null);
    expect((await patch({ testSite: true })).status).toBe(404);
  });
});

describe('the renderer', () => {
  it('is told which sites are test sites', async () => {
    db.website.findUnique.mockResolvedValue({ id: 'w1', slug: 'jordan', mode: 'NORMAL', testSite: true, liveRelease: { id: 'r1', spec: {}, createdAt: new Date() }, domains: [] });
    const res = await renderSite(new NextRequest('https://web.test/api/render/site?slug=jordan', { headers: { authorization: `Bearer ${'r'.repeat(40)}` } }));
    expect(await res.json()).toMatchObject({ found: true, testSite: true });
  });

  it('gets no form submission stored for a test site', async () => {
    db.website.findUnique.mockImplementation(({ where }: { where: { slug?: string } }) =>
      where.slug ? { id: 'w1' } : { id: 'w1', mode: 'NORMAL', testSite: true, liveRelease: { id: 'r1', spec: {} } },
    );
    process.env.RENDERER_SECRET = 'r'.repeat(40);
    const res = await renderForms(
      new NextRequest('https://web.test/api/render/forms', {
        method: 'POST',
        headers: { authorization: `Bearer ${'r'.repeat(40)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ slug: 'jordan', kind: 'volunteer', fields: { email: 'a@b.co' }, ipHash: 'a'.repeat(64) }),
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/test site/);
    expect(db.formSubmission.create).not.toHaveBeenCalled();
  });
});
