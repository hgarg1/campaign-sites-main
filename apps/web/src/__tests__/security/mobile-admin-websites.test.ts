/**
 * @jest-environment node
 *
 * MOB-33: Websites in the admin workspace. Each route behind
 * requireMobileAdmin with the web's claim (refusals audited with the web's
 * _DENIED names on the website); rebuild needs a reason and goes through the
 * web's admission; archive needs a reason, then the passkey step-up for this
 * website; both audited as on the web with the channel and device. MOB-37:
 * its links as the web's panel reads them, and a preview link issued as the
 * web issues one (the preview claim, the organization's policies, a reason,
 * audited with the channel and device; the link itself never logged).
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body, json: async () => body }) },
}));
const mockGuard = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({
  CAPABILITY_CLAIMS: {
    websites: 'system_admin_portal:websites:read',
    rebuildWebsites: 'system_admin_portal:websites:write',
    archiveWebsites: 'system_admin_portal:websites:delete',
    previewWebsites: 'system_admin_portal:websites:preview',
  },
  requireMobileAdmin: (...a: unknown[]) => mockGuard(...a),
  mobileChanges: (deviceId: string, extra: Record<string, unknown> = {}) => ({ ...extra, channel: 'mobile', deviceId }),
}));
const mockStepUp = jest.fn();
// isStepUpTarget as mobile-step-up's own (an id: letters, digits, _ and -, up to 64).
jest.mock('@/lib/mobile-step-up', () => ({
  requireStepUp: (...a: unknown[]) => mockStepUp(...a),
  isStepUpTarget: (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v),
}));
const mockAdmit = jest.fn();
// refusalBody as build-admission's (tested with the web's route, admin-rebuild.test), without loading its AI dependencies.
jest.mock('@/lib/build-admission', () => ({
  admitRun: (...a: unknown[]) => mockAdmit(...a),
  refusalBody: (r: { error: string; reason: string; runId?: string | null }) => ({ error: r.error, reason: r.reason, ...(r.runId !== undefined ? { runId: r.runId } : {}) }),
}));
const mockRevalidate = jest.fn();
const mockEffective = jest.fn();
const mockApply = jest.fn();
jest.mock('@/lib/org-cascade', () => ({ effectiveStatuses: (...a: unknown[]) => mockEffective(...a), applyOrgStatus: (...a: unknown[]) => mockApply(...a) }));
jest.mock('@/lib/admin-passkeys', () => ({ MAX_JUSTIFICATION: 500 }));
const mockSystemPolicy = jest.fn();
const mockOrgPolicy = jest.fn();
jest.mock('@/lib/system-policy', () => ({ checkSystemPolicy: (...a: unknown[]) => mockSystemPolicy(...a) }));
jest.mock('@/lib/org-policy', () => ({ checkOrgPolicy: (...a: unknown[]) => mockOrgPolicy(...a) }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: (...a: unknown[]) => mockRevalidate(...a), rendererSecret: () => 's'.repeat(40) }));
const db = {
  website: { count: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
  buildJob: { findFirst: jest.fn(), findMany: jest.fn() },
  siteRelease: { findFirst: jest.fn() },
  systemAdminAuditLog: { count: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
const mockAudit = jest.fn();
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => mockAudit(...a) }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn() } }));

import { GET as LIST } from '@/app/api/mobile/admin/websites/route';
import { GET as DETAIL } from '@/app/api/mobile/admin/websites/[id]/route';
import { POST as REBUILD } from '@/app/api/mobile/admin/websites/[id]/rebuild/route';
import { POST as ARCHIVE } from '@/app/api/mobile/admin/websites/[id]/archive/route';
import { POST as PREVIEW } from '@/app/api/mobile/admin/websites/[id]/preview/route';
import { runOutcome } from '@/lib/mobile-admin-websites';

type Res = { status: number; body: Record<string, unknown> };
const ME = { ok: true, userId: 'admin1', deviceId: 'dev-mine', permissions: { allowedClaims: [] } };
const MOBILE = { channel: 'mobile', deviceId: 'dev-mine' };
const REASON = 'The campaign asked us to refresh it';
const post = (body: unknown) => ({ json: async () => body }) as never;
const get = (url: string) => ({ nextUrl: new URL(url, 'https://campaign-sites.com') }) as never;
const P = { params: { id: 'w1' } };
const SITE = {
  id: 'w1',
  name: 'Jordan for Senate',
  slug: 'jordan',
  mode: 'NORMAL',
  modeChangedAt: null,
  modeBeforeSuspension: null,
  liveReleaseId: 'rel_1',
  activeRunId: null,
  publishedAt: new Date('2026-03-01T00:00:00Z'),
  archivedAt: null,
  createdAt: new Date('2026-02-01T00:00:00Z'),
  testSite: false,
  identityConfirmedAt: new Date('2026-03-01T00:00:00Z'),
  organization: { id: 'o1', name: 'Jordan Campaign' },
  organizationId: 'o1',
  liveRelease: { createdAt: new Date('2026-03-01T00:00:00Z'), publishedAt: new Date('2026-03-01T00:00:00Z') },
  domains: [{ hostname: 'jordanforsenate.com', isPrimary: true }],
};
const NEWER = { id: 'cmrel2preview0000000000a', createdAt: new Date('2026-12-10T11:00:00Z'), verifiedAt: new Date('2026-12-10T11:10:00Z'), approval: { status: 'PENDING' } };

beforeEach(() => {
  jest.clearAllMocks();
  mockGuard.mockResolvedValue(ME);
  mockStepUp.mockResolvedValue(null);
  mockAudit.mockResolvedValue(undefined);
  mockRevalidate.mockResolvedValue(true);
  mockEffective.mockResolvedValue(new Map([['o1', 'ACTIVE']]));
  mockAdmit.mockResolvedValue({ ok: true, runId: 'run_9' });
  db.website.findUnique.mockResolvedValue(SITE);
  db.siteRelease.findFirst.mockResolvedValue(NEWER);
  mockSystemPolicy.mockResolvedValue({ allowed: true });
  mockOrgPolicy.mockResolvedValue({ allowed: true });
  db.website.updateMany.mockResolvedValue({ count: 1 });
  db.buildJob.findFirst.mockResolvedValue(null);
  db.buildJob.findMany.mockResolvedValue([]);
  db.systemAdminAuditLog.count.mockResolvedValue(0);
  mockApply.mockResolvedValue({ suspended: 1, restored: 0, purgeFailed: 0 });
});

describe('the guard', () => {
  it('each route asks for the web’s claim; the actions’ refusals are audited on the website', async () => {
    const refusal = { status: 403, body: { code: 'missing_claim' } };
    mockGuard.mockResolvedValue({ ok: false, error: refusal });
    expect(await LIST(get('/x'))).toBe(refusal);
    expect(await DETAIL(get('/x'), P)).toBe(refusal);
    expect(await REBUILD(post({ justification: REASON }), P)).toBe(refusal);
    expect(await ARCHIVE(post({ justification: REASON }), P)).toBe(refusal);
    expect(await PREVIEW(post({ justification: REASON }), P)).toBe(refusal);
    expect(mockGuard.mock.calls.map((c) => c[1])).toEqual([
      'system_admin_portal:websites:read',
      'system_admin_portal:websites:read',
      'system_admin_portal:websites:write',
      'system_admin_portal:websites:delete',
      'system_admin_portal:websites:preview',
    ]);
    // As the web's preview route: a missing claim is ACCESS_DENIED on the claim, not a website denial.
    expect(mockGuard.mock.calls[4][2]).toBeUndefined();
    expect(mockGuard.mock.calls[2][2]).toEqual({ action: 'WEBSITE_REBUILD_DENIED', resourceType: 'Website', resourceId: 'w1', resourceName: 'Website w1' });
    expect(mockGuard.mock.calls[3][2]).toEqual({ action: 'WEBSITE_ARCHIVE_DENIED', resourceType: 'Website', resourceId: 'w1', resourceName: 'Website w1' });
    expect(mockAdmit).not.toHaveBeenCalled();
    expect(db.website.updateMany).not.toHaveBeenCalled();
  });
});

describe('the list and one website', () => {
  it('searches by name, slug or domain, newest first, 25 a page, capped', async () => {
    db.website.count.mockResolvedValue(1);
    db.website.findMany.mockResolvedValue([{ ...SITE, activeRunId: 'run_2' }]);
    const res = (await LIST(get(`/api/mobile/admin/websites?q=${'J'.repeat(300)}&page=2`))) as unknown as Res;
    const q = 'J'.repeat(100);
    expect(db.website.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { slug: { contains: q, mode: 'insensitive' } }, { domains: { some: { hostname: { contains: q.toLowerCase() } } } }] },
        skip: 25,
        take: 25,
      }),
    );
    expect(res.body).toEqual({
      websites: [{ id: 'w1', name: 'Jordan for Senate', slug: 'jordan', address: 'jordanforsenate.com', platformHost: expect.stringMatching(/^jordan\./), organization: { id: 'o1', name: 'Jordan Campaign' }, mode: 'normal', live: true, building: true }],
      total: 1,
      page: 2,
      pageSize: 25,
    });
  });

  it('shows one, with its last run as its stage rows tell it, and only that', async () => {
    db.buildJob.findFirst.mockResolvedValue({ runId: 'run_1', createdAt: new Date('2026-12-10T10:00:00Z') });
    db.buildJob.findMany.mockResolvedValue([
      { stage: 'BUILDER', status: 'COMPLETED', error: null, completedAt: new Date('2026-12-10T10:05:00Z') },
      { stage: 'CICD_BUILDER', status: 'FAILED', error: 'secret stack trace', completedAt: new Date('2026-12-10T10:09:00Z') },
      { stage: 'DEPLOYMENT', status: 'CANCELLED', error: null, completedAt: null },
    ]);
    mockEffective.mockResolvedValue(new Map([['o1', 'SUSPENDED']]));
    const res = (await DETAIL(get('/x'), P)) as unknown as Res;
    expect(db.buildJob.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { runId: 'run_1', stage: { not: 'EDITOR' } } }));
    expect(res.body).toStrictEqual({
      id: 'w1',
      name: 'Jordan for Senate',
      slug: 'jordan',
      address: 'jordanforsenate.com',
      platformHost: expect.stringMatching(/^jordan\./),
      organization: { id: 'o1', name: 'Jordan Campaign', active: false },
      mode: 'normal',
      modeSince: null,
      suspendedWithOrganization: false,
      live: true,
      building: false,
      publishedAt: '2026-03-01T00:00:00.000Z',
      archivedAt: null,
      createdAt: '2026-02-01T00:00:00.000Z',
      testSite: false,
      identityConfirmed: true,
      // The stage is enough here; the error is the run's, in Builds (MOB-36).
      lastBuild: { outcome: 'failed', startedAt: '2026-12-10T10:00:00.000Z', finishedAt: '2026-12-10T10:09:00.000Z', failedStage: 'building the release', runId: 'run_1' },
      // MOB-37: as the web's links panel reads them; the release id stays on the server.
      links: {
        live: { state: 'live', url: 'https://jordanforsenate.com', platformUrl: expect.stringMatching(/^https:\/\/jordan\./), publishedAt: '2026-03-01T00:00:00.000Z' },
        preview: { releaseId: 'cmrel2preview0000000000a', createdAt: '2026-12-10T11:00:00.000Z', verified: true, approval: 'PENDING' },
        previewPolicy: { allowed: true },
      },
    });
  });

  it('a run’s outcome: failed, then stopped (a cancel leaves the stages done as they were), then running, else built', () => {
    expect(runOutcome(['COMPLETED', 'FAILED', 'CANCELLED'])).toBe('failed');
    expect(runOutcome(['COMPLETED', 'CANCELLED', 'CANCELLED'])).toBe('cancelled');
    expect(runOutcome(['COMPLETED', 'IN_PROGRESS', 'PENDING'])).toBe('running');
    expect(runOutcome(['COMPLETED', 'COMPLETED'])).toBe('built');
  });

  it('a run still going has no finish time', async () => {
    db.buildJob.findFirst.mockResolvedValue({ runId: 'run_1', createdAt: new Date('2026-12-10T10:00:00Z') });
    db.buildJob.findMany.mockResolvedValue([
      { stage: 'BUILDER', status: 'COMPLETED', error: null, completedAt: new Date('2026-12-10T10:05:00Z') },
      { stage: 'AUDITOR_1', status: 'IN_PROGRESS', error: null, completedAt: null },
    ]);
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.lastBuild).toEqual({ outcome: 'running', startedAt: '2026-12-10T10:00:00.000Z', finishedAt: null, failedStage: null, runId: 'run_1' });
  });

  it('suspended with its organization; never built', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, mode: 'SUSPENDED', modeBeforeSuspension: 'NORMAL', modeChangedAt: new Date('2026-12-01T00:00:00Z'), domains: [] });
    const res = (await DETAIL(get('/x'), P)) as unknown as Res;
    expect(res.body).toMatchObject({ mode: 'suspended', suspendedWithOrganization: true, modeSince: '2026-12-01T00:00:00.000Z', address: null, lastBuild: null });
  });

  it('an unknown website is a 404; an error a plain 500', async () => {
    db.website.findUnique.mockResolvedValue(null);
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).status).toBe(404);
    db.website.findUnique.mockRejectedValue(new Error('db down: secret'));
    expect(await DETAIL(get('/x'), P)).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t load this website. Try again.' } }));
    db.website.count.mockRejectedValue(new Error('db down: secret'));
    expect(await LIST(get('/x'))).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t search websites. Try again.' } }));
  });
});

describe('rebuild', () => {
  it('needs a reason, then goes through the web’s admission, audited with the channel and device; no step-up', async () => {
    expect(((await REBUILD(post({ justification: 'short' }), P)) as unknown as Res).status).toBe(400);
    expect(((await REBUILD(post(null), P)) as unknown as Res).status).toBe(400);
    expect(mockAdmit).not.toHaveBeenCalled();
    const res = (await REBUILD(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toEqual(expect.objectContaining({ status: 202, body: { runId: 'run_9', publishes: true } }));
    expect(mockStepUp).not.toHaveBeenCalled();
    expect(mockAdmit).toHaveBeenCalledWith({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'admin1', mode: 'rebuild', source: 'admin', canPublish: true, justification: REASON });
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'WEBSITE_REBUILD', resourceId: 'w1', performedBy: 'admin1', changes: { ...MOBILE, runId: 'run_9', source: 'admin', publishes: true }, status: 'success' }),
    );
  });

  it('an archived or suspended site isn’t built: refused and recorded, admission never asked', async () => {
    for (const [mode, reason] of [['ARCHIVED', 'site_archived'], ['SUSPENDED', 'site_suspended']]) {
      db.website.findUnique.mockResolvedValue({ ...SITE, mode });
      const res = (await REBUILD(post({ justification: REASON }), P)) as unknown as Res;
      expect(res).toMatchObject({ status: 409, body: { reason } });
      expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_REBUILD_REFUSED', changes: { ...MOBILE, reason } }));
    }
    expect(mockAdmit).not.toHaveBeenCalled();
  });

  it('five builds in ten minutes is the most an admin starts from the app: the sixth is refused, recorded', async () => {
    db.systemAdminAuditLog.count.mockResolvedValue(5);
    const res = (await REBUILD(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toMatchObject({ status: 429, body: { reason: 'rate_limited' } });
    expect(db.systemAdminAuditLog.count).toHaveBeenCalledWith({ where: { performedBy: 'admin1', action: 'WEBSITE_REBUILD', performedAt: { gte: expect.any(Date) } } });
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_REBUILD_REFUSED', errorMessage: 'Too many builds started', changes: { ...MOBILE, reason: 'rate_limited' } }));
    expect(mockAdmit).not.toHaveBeenCalled();
  });

  it('what isn’t an id is a 404, with nothing recorded and no guard asked', async () => {
    const junk = { params: { id: 'x'.repeat(5000) } };
    expect(((await REBUILD(post({ justification: REASON }), junk)) as unknown as Res).status).toBe(404);
    expect(((await ARCHIVE(post({ justification: REASON }), junk)) as unknown as Res).status).toBe(404);
    expect(((await ARCHIVE(post({ justification: REASON }), { params: { id: '../w1' } })) as unknown as Res).status).toBe(404);
    expect(mockGuard).not.toHaveBeenCalled();
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it('a site never live is built and held: an admin doesn’t take a campaign live', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, liveReleaseId: null });
    expect(((await REBUILD(post({ justification: REASON }), P)) as unknown as Res).body).toEqual({ runId: 'run_9', publishes: false });
    expect(mockAdmit.mock.calls[0][0]).toMatchObject({ canPublish: false });
  });

  it('admission’s refusals come back with their reason, audited; a suspended organization is a 409, not an access refusal', async () => {
    mockAdmit.mockResolvedValue({ ok: false, status: 409, reason: 'run_active', error: 'A build is already running for this site', runId: 'run_1' });
    expect(await REBUILD(post({ justification: REASON }), P)).toEqual(
      expect.objectContaining({ status: 409, body: { error: 'A build is already running for this site', reason: 'run_active', runId: 'run_1' } }),
    );
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_REBUILD_REFUSED', changes: { ...MOBILE, reason: 'run_active', runId: 'run_1' } }));
    mockAdmit.mockResolvedValue({ ok: false, status: 403, reason: 'org_inactive', error: 'This organization is suspended or deactivated' });
    expect(await REBUILD(post({ justification: REASON }), P)).toEqual(
      expect.objectContaining({ status: 409, body: { error: 'Its organization is suspended or deactivated, so it can’t be built', reason: 'org_inactive' } }),
    );
    db.website.findUnique.mockResolvedValue(null);
    expect(((await REBUILD(post({ justification: REASON }), P)) as unknown as Res).status).toBe(404);
  });

  it('an error is a plain 500, audited', async () => {
    mockAdmit.mockRejectedValue(new Error('db down: secret'));
    expect(await REBUILD(post({ justification: REASON }), P)).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t start a build. Try again.' } }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_REBUILD_ERROR', resourceId: 'w1', status: 'failure', changes: MOBILE }));
  });
});

describe('archive', () => {
  it('needs a reason first (keeping the confirmation), then the step-up for this website; the web’s rules and audit', async () => {
    for (const body of [{ justification: 'short' }, null, { justification: 7 }]) expect(((await ARCHIVE(post(body), P)) as unknown as Res).status).toBe(400);
    expect(mockStepUp).not.toHaveBeenCalled();
    const res = (await ARCHIVE(post({ justification: REASON }), P)) as unknown as Res;
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ archivedAt: expect.any(String), rendererPurged: true });
    expect(mockStepUp).toHaveBeenCalledWith(ME, { action: 'archive_website', target: 'w1' });
    expect(db.website.updateMany).toHaveBeenCalledWith({ where: { id: 'w1', mode: 'NORMAL', activeRunId: null }, data: expect.objectContaining({ mode: 'ARCHIVED' }) });
    expect(mockRevalidate).toHaveBeenCalledWith({ slug: 'jordan', hostnames: ['jordanforsenate.com'] }, { immediate: true });
    expect(mockApply).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'WEBSITE_ARCHIVED', resourceId: 'w1', performedBy: 'admin1', justification: REASON, changes: expect.objectContaining({ ...MOBILE, mode: { from: 'NORMAL', to: 'ARCHIVED' } }) }),
    );
  });

  it('without the step-up nothing changes, and the attempt is audited', async () => {
    const need = { status: 403, body: { code: 'step_up_required' } };
    mockStepUp.mockResolvedValue(need);
    expect(await ARCHIVE(post({ justification: REASON }), P)).toBe(need);
    expect(db.website.updateMany).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_ARCHIVE_DENIED', resourceId: 'w1', errorMessage: 'Step-up required', changes: MOBILE }));
  });

  it('its organization taken down meanwhile: the cascade runs again, so the takedown wins', async () => {
    mockEffective.mockResolvedValue(new Map([['o1', 'SUSPENDED']]));
    expect(((await ARCHIVE(post({ justification: REASON }), P)) as unknown as Res).status).toBe(200);
    expect(mockApply).toHaveBeenCalledWith(['o1']);
  });

  it('the web’s refusals come back as they are: suspended, already archived, building, changed meanwhile', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, activeRunId: 'run_2' });
    expect(await ARCHIVE(post({ justification: REASON }), P)).toEqual(
      expect.objectContaining({ status: 409, body: { error: 'A build is running for this website; archive it once the build finishes' } }),
    );
    db.website.findUnique.mockResolvedValue({ ...SITE, mode: 'SUSPENDED' });
    expect(((await ARCHIVE(post({ justification: REASON }), P)) as unknown as Res).status).toBe(409);
    db.website.findUnique.mockResolvedValue({ ...SITE, mode: 'ARCHIVED' });
    expect(((await ARCHIVE(post({ justification: REASON }), P)) as unknown as Res).status).toBe(409);
    db.website.findUnique.mockResolvedValue(SITE);
    db.website.updateMany.mockResolvedValue({ count: 0 });
    expect(((await ARCHIVE(post({ justification: REASON }), P)) as unknown as Res).status).toBe(409);
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_ARCHIVE_FAILED', changes: MOBILE }));
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it('an error is a plain 500, audited', async () => {
    db.website.findUnique.mockRejectedValue(new Error('db down: secret'));
    expect(await ARCHIVE(post({ justification: REASON }), P)).toEqual(expect.objectContaining({ status: 500, body: { error: 'Couldn’t archive this website. Try again.' } }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_ARCHIVE_ERROR', resourceId: 'w1' }));
  });
});

describe('links and preview links (MOB-37)', () => {
  it('its address by its mode: maintenance shows its page, suspended and archived serve nothing, never published has none', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, mode: 'MAINTENANCE' });
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.links).toMatchObject({ live: { state: 'maintenance', url: 'https://jordanforsenate.com' } });
    db.website.findUnique.mockResolvedValue({ ...SITE, mode: 'SUSPENDED' });
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.links).toMatchObject({ live: { state: 'suspended', url: null, platformUrl: null } });
    // Never published, in maintenance: its address shows the maintenance page all the same.
    db.website.findUnique.mockResolvedValue({ ...SITE, mode: 'MAINTENANCE', liveReleaseId: null, liveRelease: null });
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.links).toMatchObject({ live: { state: 'maintenance', url: 'https://jordanforsenate.com', publishedAt: null } });
    db.website.findUnique.mockResolvedValue({ ...SITE, mode: 'ARCHIVED', liveReleaseId: null, liveRelease: null });
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.links).toMatchObject({ live: { state: 'archived', url: null } });
    db.website.findUnique.mockResolvedValue({ ...SITE, liveReleaseId: null, liveRelease: null });
    db.siteRelease.findFirst.mockResolvedValue(null);
    mockSystemPolicy.mockClear();
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.links).toEqual({
      live: { state: 'not_published', url: null, platformUrl: null, publishedAt: null },
      preview: null,
      previewPolicy: { allowed: true },
    });
    // Nothing to preview: the policies aren't asked.
    expect(mockSystemPolicy).not.toHaveBeenCalled();
  });

  it('a policy that turns preview links off says so on the website, failing closed when it can’t be read', async () => {
    mockOrgPolicy.mockResolvedValue({ allowed: false, reason: 'A parent organization turned previews off' });
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.links).toMatchObject({ previewPolicy: { allowed: false, why: 'denied' } });
    // The policy engine's own words stay on the web.
    expect(JSON.stringify(((await DETAIL(get('/x'), P)) as unknown as Res).body)).not.toContain('parent organization turned');
    mockSystemPolicy.mockRejectedValue(new Error('policy engine down'));
    expect(((await DETAIL(get('/x'), P)) as unknown as Res).body.links).toMatchObject({ previewPolicy: { allowed: false, why: 'unreadable' } });
  });

  it('issues a two-hour link to the newest unpublished release, with a reason, audited with the channel and device, never logging the link', async () => {
    const res = (await PREVIEW(post({ justification: REASON }), P)) as unknown as Res;
    expect(res.status).toBe(200);
    const url = res.body.url as string;
    expect(url).toMatch(/cmrel2preview0000000000a/);
    expect(new Date(res.body.expiresAt as string).getTime()).toBeGreaterThan(Date.now() + 110 * 60_000);
    expect(res.body.releaseId).toBe('cmrel2preview0000000000a');
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'WEBSITE_PREVIEW_LINK_ISSUED',
        resourceId: 'w1',
        performedBy: 'admin1',
        justification: REASON,
        status: 'success',
        changes: { ...MOBILE, releaseId: 'cmrel2preview0000000000a', expiresAt: res.body.expiresAt },
      }),
    );
    // The token is in the link, never in the record.
    expect(JSON.stringify(mockAudit.mock.calls)).not.toContain(new URL(url).search.slice(1) || url);
  });

  it('needs a reason; a policy refusal is a 409 (a 403 is about the admin’s own access), audited; nothing to preview is a 409', async () => {
    expect(((await PREVIEW(post({}), P)) as unknown as Res).status).toBe(400);
    expect(((await PREVIEW(post({ justification: 'short' }), P)) as unknown as Res).status).toBe(400);
    mockSystemPolicy.mockResolvedValue({ allowed: false, reason: 'websites.preview is denied by system policy' });
    let res = (await PREVIEW(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toMatchObject({ status: 409, body: { error: 'Preview links are turned off for this organization by its policies.' } });
    expect(mockAudit).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'WEBSITE_PREVIEW_LINK_DENIED', status: 'failure', changes: MOBILE }));
    mockSystemPolicy.mockResolvedValue({ allowed: true });
    db.siteRelease.findFirst.mockResolvedValue(null);
    res = (await PREVIEW(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toMatchObject({ status: 409, body: { error: 'There’s nothing newer than the live site to preview.' } });
    // Policies that can't be read: a 503 to try again, still audited, never a link.
    db.siteRelease.findFirst.mockResolvedValue(NEWER);
    mockOrgPolicy.mockRejectedValue(new Error('policy engine down'));
    res = (await PREVIEW(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toMatchObject({ status: 503, body: { error: 'Couldn’t check whether preview links are allowed. Try again.' } });
    expect(mockAudit).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'WEBSITE_PREVIEW_LINK_DENIED', status: 'failure' }));
  });

  it('what isn’t an id is a 404 with no guard asked; an unknown website a 404; an error a plain 500, audited', async () => {
    expect(((await PREVIEW(post({ justification: REASON }), { params: { id: '../x' } })) as unknown as Res).status).toBe(404);
    expect(mockGuard).not.toHaveBeenCalled();
    db.website.findUnique.mockResolvedValue(null);
    expect(((await PREVIEW(post({ justification: REASON }), P)) as unknown as Res).status).toBe(404);
    db.website.findUnique.mockRejectedValue(new Error('db down: postgres://secret@host'));
    const res = (await PREVIEW(post({ justification: REASON }), P)) as unknown as Res;
    expect(res).toMatchObject({ status: 500, body: { error: 'Couldn’t make a preview link. Try again.' } });
    expect(mockAudit).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'WEBSITE_PREVIEW_LINK_ERROR', status: 'failure', changes: MOBILE }));
  });
});
