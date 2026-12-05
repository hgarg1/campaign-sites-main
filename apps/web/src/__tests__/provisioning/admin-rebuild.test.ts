/**
 * @jest-environment node
 *
 * PW-212: the admin rebuild starts a provisioning run through admission, with
 * the admin's justification on the run and in the audit trail.
 */
import { NextRequest } from 'next/server';

const db = { website: { findUnique: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: jest.fn() }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/build-admission', () => {
  const actual = jest.requireActual('@/lib/build-admission');
  return { admitRun: jest.fn(), refusalBody: actual.refusalBody };
});
jest.mock('workflow/api', () => ({ start: jest.fn() }));
jest.mock('workflow', () => ({ FatalError: class FatalError extends Error {}, getStepMetadata: () => ({ attempt: 1 }) }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/member-policy', () => ({ checkMemberPermission: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ isOrgAccessible: jest.fn() }));
jest.mock('@/lib/go-live-policy', () => ({ goLiveAfterJob: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({}));
jest.mock('@campaignsites/ai-pipeline', () => ({}));

import { POST } from '@/app/api/admin/websites/[id]/rebuild/route';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { admitRun } from '@/lib/build-admission';
import { runOrigin } from '@/lib/admin-live';

const audit = logSystemAdminAction as jest.Mock;
const admit = admitRun as jest.Mock;

function call(body: unknown, { cookie = true, raw }: { cookie?: boolean; raw?: string } = {}) {
  const req = new NextRequest('http://localhost/api/admin/websites/w1/rebuild', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie: 'campaignsites_session=tok' } : {}) },
  });
  return POST(req, { params: { id: 'w1' } });
}

beforeEach(() => {
  jest.clearAllMocks();
  (parseAndVerifySessionToken as jest.Mock).mockResolvedValue({ userId: 'admin_1' });
  (hasSystemAdminPermission as jest.Mock).mockResolvedValue(true);
  db.website.findUnique.mockResolvedValue({ id: 'w1', name: 'Jordan for Senate', organizationId: 'o1', liveReleaseId: 'rel_0' });
  admit.mockResolvedValue({ ok: true, runId: 'wrun_9' });
});

describe('PW-212 admin rebuild', () => {
  it('starts a run through admission, marked as admin-initiated with the justification', async () => {
    const res = await call({ justification: '  Campaign asked us to refresh the site  ' });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ runId: 'wrun_9', websiteId: 'w1', publishes: true });
    expect(admit).toHaveBeenCalledWith({
      websiteId: 'w1',
      organizationId: 'o1',
      actorUserId: 'admin_1',
      mode: 'rebuild',
      source: 'admin',
      canPublish: true,
      justification: 'Campaign asked us to refresh the site',
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'WEBSITE_REBUILD',
        resourceId: 'w1',
        performedBy: 'admin_1',
        justification: 'Campaign asked us to refresh the site',
        changes: { runId: 'wrun_9', source: 'admin', publishes: true },
        status: 'success',
      }),
    );
  });

  it('holds the release of a site that has never been live: an admin does not take a campaign live', async () => {
    db.website.findUnique.mockResolvedValue({ id: 'w1', name: 'Draft', organizationId: 'o1', liveReleaseId: null });
    const res = await call({ justification: 'Retry after the fix' });
    expect(await res.json()).toMatchObject({ publishes: false });
    expect(admit.mock.calls[0][0]).toMatchObject({ canPublish: false });
  });

  it('passes admission refusals through with their reason, and audits them', async () => {
    admit.mockResolvedValue({ ok: false, status: 409, reason: 'run_active', error: 'A build is already running for this site', runId: 'wrun_1' });
    const res = await call({ justification: 'Retry' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'A build is already running for this site', reason: 'run_active', runId: 'wrun_1' });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'WEBSITE_REBUILD_REFUSED',
        status: 'failure',
        errorMessage: 'A build is already running for this site',
        changes: { reason: 'run_active', runId: 'wrun_1' },
      }),
    );

    admit.mockResolvedValue({ ok: false, status: 429, reason: 'llm_budget_exceeded', error: 'Over budget' });
    const r2 = await call({ justification: 'Retry' });
    expect(r2.status).toBe(429);
    expect(await r2.json()).toEqual({ error: 'Over budget', reason: 'llm_budget_exceeded' });
  });

  it('requires a justification', async () => {
    for (const res of [await call({}), await call({ justification: '   ' }), await call(null, { raw: 'not json' })]) {
      expect(res.status).toBe(400);
    }
    expect((await call({ justification: 'x'.repeat(1001) })).status).toBe(400);
    expect(admit).not.toHaveBeenCalled();
  });

  it('refuses without a session or the permission, and 404s an unknown site', async () => {
    expect((await call({ justification: 'x' }, { cookie: false })).status).toBe(401);

    (hasSystemAdminPermission as jest.Mock).mockResolvedValueOnce(false);
    expect((await call({ justification: 'x' })).status).toBe(403);
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'WEBSITE_REBUILD_DENIED' }));

    db.website.findUnique.mockResolvedValueOnce(null);
    expect((await call({ justification: 'x' })).status).toBe(404);
    expect(admit).not.toHaveBeenCalled();
  });
});

describe('PW-212 jobs list: who started the run', () => {
  it('reads the source, actor and justification admission wrote on the stage rows', () => {
    expect(runOrigin({ key: 'w1:abc', source: 'admin', actorUserId: 'admin_1', justification: 'Refresh' })).toEqual({
      source: 'admin',
      startedBy: 'admin_1',
      justification: 'Refresh',
    });
    expect(runOrigin({ source: 'tenant', actorUserId: 'u1' })).toEqual({ source: 'tenant', startedBy: 'u1', justification: null });
    expect(runOrigin(null)).toEqual({ source: null, startedBy: null, justification: null });
    expect(runOrigin({ source: 'hacker' })).toMatchObject({ source: null });
  });
});
