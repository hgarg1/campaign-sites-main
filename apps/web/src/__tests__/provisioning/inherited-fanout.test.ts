/**
 * @jest-environment node
 *
 * PW-305: the per-site decisions of an inherited-change fan-out, and its
 * routing in the domain-event workflow. The end to end case (a state rebrand
 * over real releases and policies, no LLMLog rows) is a sim scenario:
 * `sim/scenarios-inherited.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const db = {
  website: { findUnique: jest.fn() },
  organizationAncestry: { findMany: jest.fn() },
  opsJob: { findUnique: jest.fn(), update: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn(async () => ({ sent: true, emailed: 1 })) }));
jest.mock('@/lib/go-live-policy', () => ({ goLiveAfterJob: jest.fn() }));
const settleEndedLinks = jest.fn(async (_orgId: string) => ({ ended: ['o9'] }));
jest.mock('@/lib/billing/links', () => ({ settleEndedLinks: (orgId: string) => settleEndedLinks(orgId) }));
jest.mock('@/lib/org-cascade', () => ({ cascadeOrgIds: jest.fn(async () => []), applyOrgStatus: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => {
  const actual = jest.requireActual('@campaignsites/provisioning-core/src/site-design-lock');
  return {
    applySiteDesignLock: actual.applySiteDesignLock,
    canonicalJson: (v: unknown) => JSON.stringify(v, Object.keys(v as object).sort()),
    upgradeStoredSpec: (s: unknown) => s,
    resolveSiteDesignLock: jest.fn(),
    createReleaseFromSpec: jest.fn(),
    verifyRelease: jest.fn(),
  };
});
jest.mock('@/lib/inherited-fanout', () => {
  const actual = jest.requireActual('@/lib/inherited-fanout');
  return { ...actual, inheritingSiteIds: jest.fn(actual.inheritingSiteIds), refreshInheritedBatch: jest.fn(actual.refreshInheritedBatch) };
});

import { createReleaseFromSpec, resolveSiteDesignLock } from '@campaignsites/provisioning-core';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { refreshInherited, refreshInheritedBatch, inheritingSiteIds, type FanOutDeps } from '@/lib/inherited-fanout';
import { handleDomainEvent } from '@/workflows/domain-event';

const lockMock = resolveSiteDesignLock as jest.Mock;
const createMock = createReleaseFromSpec as jest.Mock;
const notify = notifyOrgAdmins as jest.Mock;

const LIVE_SPEC = { version: 3, site: { name: 'Jordan' }, theme: { direction: 'civic', brand: '#111111', accent: '#222222' }, pages: [] };
const site = (over: Record<string, unknown> = {}) => ({
  id: 'w1', name: 'Jordan for Senate', organizationId: 'o2', activeRunId: null, liveRelease: { id: 'r1', spec: LIVE_SPEC }, ...over,
});
let deps: FanOutDeps & { verify: jest.Mock; goLive: jest.Mock };

beforeEach(() => {
  jest.clearAllMocks();
  db.website.findUnique.mockResolvedValue(site());
  lockMock.mockResolvedValue({ brand: '#123456', sourceOrgId: 'o1', sourceOrgName: 'State Party' });
  createMock.mockResolvedValue({ ok: true, created: true, release: { id: 'r2' }, warnings: [] });
  deps = { verify: jest.fn(async () => ({ ok: true })), goLive: jest.fn(async () => ({ live: true, result: {} })) } as typeof deps;
});

describe('refreshInherited', () => {
  it('re-releases the live spec with the new lock (not the draft), verifies it and lets the policy publish', async () => {
    expect(await refreshInherited('w1', 'u1', deps)).toBe('published');
    expect(createMock).toHaveBeenCalledWith('w1', { ...LIVE_SPEC, theme: { ...LIVE_SPEC.theme, brand: '#123456' } }, 'u1');
    expect(deps.verify).toHaveBeenCalledWith('r2');
    expect(deps.goLive).toHaveBeenCalledWith({ websiteId: 'w1', releaseId: 'r2', actorUserId: 'u1' });
  });

  it('skips an archived site, even one with a live release; a suspended one is kept current', async () => {
    db.website.findUnique.mockResolvedValue(site({ mode: 'ARCHIVED' }));
    expect(await refreshInherited('w1', 'u1', deps)).toBe('not_live');
    expect(createMock).not.toHaveBeenCalled();
    db.website.findUnique.mockResolvedValue(site({ mode: 'SUSPENDED' }));
    expect(await refreshInherited('w1', 'u1', deps)).not.toBe('not_live');
  });

  it('skips a site whose theme comes out the same, one not live, and one with a build running', async () => {
    lockMock.mockResolvedValue({ brand: '#111111', sourceOrgId: 'o1', sourceOrgName: 'State Party' });
    expect(await refreshInherited('w1', 'u1', deps)).toBe('unchanged');
    lockMock.mockResolvedValue(null);
    expect(await refreshInherited('w1', 'u1', deps)).toBe('unchanged');
    db.website.findUnique.mockResolvedValue(site({ liveRelease: null }));
    expect(await refreshInherited('w1', 'u1', deps)).toBe('not_live');
    db.website.findUnique.mockResolvedValue(site({ activeRunId: 'run-1' }));
    expect(await refreshInherited('w1', 'u1', deps)).toBe('building');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('a release that fails verification is not offered to the policy', async () => {
    deps.verify.mockResolvedValue({ ok: false, failures: ['/: the page does not render'] });
    expect(await refreshInherited('w1', null, deps)).toBe('failed');
    expect(deps.goLive).not.toHaveBeenCalled();
    expect(createMock).toHaveBeenCalledWith('w1', expect.anything(), 'system:inherited');
  });

  it('held by policy: the org’s admins hear it is ready to publish, once per release', async () => {
    deps.goLive.mockResolvedValue({ live: false, held: true, reason: 'websites.auto_publish is denied by a parent organization', approvable: true });
    expect(await refreshInherited('w1', 'u1', deps)).toBe('held');
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'WEBSITE_APPROVAL_REQUESTED', organizationId: 'o2', key: 'inherited:r2', actionText: 'Review and publish' }));
    expect(notify.mock.calls[0][0].body).toContain('State Party changed the design');
  });

  it('one site throwing does not stop the batch', async () => {
    db.website.findUnique.mockRejectedValueOnce(new Error('db blip')).mockResolvedValue(site());
    expect(await refreshInheritedBatch(['w0', 'w1'], 'u1', deps)).toEqual({ unchanged: 0, not_live: 0, building: 0, published: 1, held: 0, failed: 1 });
  });
});

describe('the workflow', () => {
  const job = (kind: string, type: string) => db.opsJob.findUnique.mockResolvedValue({ kind, input: { type, orgId: 'o1', actorUserId: 'u1', source: 't' }, status: 'PENDING' });

  it('org.inherited fans out over the descendants in batches of ten', async () => {
    (inheritingSiteIds as jest.Mock).mockResolvedValue(Array.from({ length: 23 }, (_, i) => `w${i}`));
    (refreshInheritedBatch as jest.Mock).mockImplementation(async (ids: string[]) => ({ unchanged: ids.length, not_live: 0, building: 0, published: 0, held: 0, failed: 0 }));
    job('org.inherited', 'org.branding_changed');
    expect(await handleDomainEvent({ jobId: 'j1' })).toEqual({ sites: 23, unchanged: 23, not_live: 0, building: 0, published: 0, held: 0, failed: 0 });
    expect((refreshInheritedBatch as jest.Mock).mock.calls.map((c) => c[0].length)).toEqual([10, 10, 3]);
    expect((refreshInheritedBatch as jest.Mock).mock.calls[0][1]).toBe('u1');
  });

  it('a re-parent runs the status cascade, the fan-out, then settles payer links it ended; a suspension only the cascade', async () => {
    (inheritingSiteIds as jest.Mock).mockResolvedValue([]);
    job('org.cascade', 'org.reparented');
    expect(await handleDomainEvent({ jobId: 'j1' })).toMatchObject({ orgs: 0, inherited: { sites: 0 }, billing: { ended: ['o9'] } });
    expect(settleEndedLinks).toHaveBeenCalledTimes(1);
    job('org.cascade', 'org.suspended');
    const suspended = await handleDomainEvent({ jobId: 'j2' });
    expect(suspended).not.toHaveProperty('inherited');
    expect(suspended).not.toHaveProperty('billing');
    expect(settleEndedLinks).toHaveBeenCalledTimes(1);
  });
});

describe('no model calls', () => {
  it('the fan-out reaches no model client', () => {
    const src = (p: string) => readFileSync(join(__dirname, '..', '..', p), 'utf8');
    for (const file of ['lib/inherited-fanout.ts', 'workflows/domain-event.ts', 'workflows/domain-event-steps.ts']) {
      expect(src(file)).not.toMatch(/ai-pipeline|callModel|generateText|streamText|@ai-sdk/);
    }
  });
});
