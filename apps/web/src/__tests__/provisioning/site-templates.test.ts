/**
 * @jest-environment node
 */

const db = {
  organizationAncestry: { findMany: jest.fn() },
  organization: { findMany: jest.fn(), findUnique: jest.fn() },
  template: { findFirst: jest.fn(), findMany: jest.fn() },
  website: { create: jest.fn(), count: jest.fn(async () => 0) },
  billingPlan: { findMany: jest.fn(async () => require('../billing/helpers').SEEDED_PLAN_ROWS) },
  // SEO-43: no slug is held.
  siteTombstone: { findUnique: jest.fn(async () => null), deleteMany: jest.fn(async () => ({ count: 0 })) },
  // BILL-7: the site count is checked in a transaction with the insert.
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  $executeRaw: jest.fn(async () => 1),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
// BILL-7: the org is on Legacy (unlimited sites) unless a test says otherwise.
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  entitlements: jest.fn(async () => require('../billing/helpers').fakeEntitlements()),
}));
jest.mock('@/lib/website-access', () => ({
  authorizeWebsiteRequest: jest.fn(async () => ({ ok: true, userId: 'u1', website: null })),
}));
// PW-203: admission itself is tested in build-admission.test.ts.
jest.mock('@/lib/build-admission', () => ({
  admitRun: jest.fn(),
  refusalBody: (r: { error: string; reason: string; runId?: string | null }) => ({
    error: r.error,
    reason: r.reason,
    ...(r.runId !== undefined ? { runId: r.runId } : {}),
  }),
}));

import { NextRequest } from 'next/server';
import { findPlaceholders, parseSiteSpec } from '@campaignsites/site-spec';
import { listTemplates } from '@campaignsites/site-components/src/templates';
import { applySiteDesignLock, assembleSpecInput, lockedThemeChanges, resolveSiteDesignLock } from '@campaignsites/provisioning-core';
import { POST } from '@/app/api/tenant/[orgId]/websites/route';
import { admitRun } from '@/lib/build-admission';

const row = (key: string) => {
  const t = listTemplates().find((x) => x.key === key)!;
  return {
    id: t.key,
    name: t.name,
    description: t.description,
    thumbnail: `/templates/${t.key}.webp`,
    category: t.category,
    tags: t.tags,
    sourceCode: { kind: 'site-spec-skeleton', specVersion: 1, direction: t.direction, pages: t.pages },
  };
};

const orgs = {
  state: { id: 'state', name: 'State Party', branding: { siteDesign: { lockChildren: true, direction: 'civic-classic', brand: '#123456' } } },
  county: { id: 'county', name: 'County Party', branding: { siteDesign: { lockChildren: false } } },
  bad: { id: 'bad', name: 'Bad', branding: { siteDesign: { lockChildren: true, direction: 'not-a-direction' } } },
};

function ancestry(ids: string[]) {
  db.organizationAncestry.findMany.mockResolvedValue(ids.map((ancestorId) => ({ ancestorId })));
  db.organization.findMany.mockResolvedValue(ids.map((id) => orgs[id as keyof typeof orgs]));
}

const post = (body: unknown) =>
  POST(new NextRequest('http://x/api/tenant/campaign/websites', { method: 'POST', body: JSON.stringify(body) }), { params: { orgId: 'campaign' } });

beforeEach(() => {
  jest.clearAllMocks();
  ancestry([]);
  db.organization.findUnique.mockResolvedValue({ partyAffiliation: 'DEMOCRAT' });
  db.template.findFirst.mockImplementation(({ where }) => Promise.resolve(listTemplates().some((t) => t.key === where.id) ? row(where.id) : null));
  db.website.create.mockImplementation(({ data }) => Promise.resolve({ id: 'w1', ...data }));
});

describe('site design lock (PW-106)', () => {
  it('takes the nearest ancestor that locks, skipping ones that do not and malformed settings', async () => {
    ancestry(['county', 'bad', 'state']);
    expect(await resolveSiteDesignLock('campaign')).toEqual({ direction: 'civic-classic', brand: '#123456', sourceOrgId: 'state', sourceOrgName: 'State Party' });
    expect(db.organizationAncestry.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { descendantId: 'campaign', depth: { gt: 0 } }, orderBy: { depth: 'asc' } }));
  });

  it('is null without a locking ancestor', async () => {
    ancestry(['county']);
    expect(await resolveSiteDesignLock('campaign')).toBeNull();
  });

  it('overrides only the locked fields and names edits that fight the lock', () => {
    const lock = { direction: 'civic-classic' as const, sourceOrgId: 's', sourceOrgName: 'S' };
    expect(applySiteDesignLock({ direction: 'hometown', brand: '#000000' }, lock)).toEqual({ direction: 'civic-classic', brand: '#000000' });
    expect(lockedThemeChanges({ direction: 'hometown', brand: '#000000' }, lock)).toEqual(['direction']);
    expect(lockedThemeChanges({ direction: 'civic-classic' }, lock)).toEqual([]);
    expect(applySiteDesignLock({ direction: 'hometown' }, null)).toEqual({ direction: 'hometown' });
  });

  it('wins over the draft when a release is assembled', () => {
    const spec = assembleSpecInput({
      website: { name: 'X', electionDate: null, siteDraft: { theme: { direction: 'hometown', brand: '#000000', accent: '#111111' } } },
      org: { partyAffiliation: null },
      pages: [],
      lock: { direction: 'civic-classic', brand: '#123456', sourceOrgId: 's', sourceOrgName: 'S' },
    });
    expect(spec.theme).toMatchObject({ direction: 'civic-classic', brand: '#123456', accent: '#111111' });
  });
});

describe('creating a site from a template (PW-106)', () => {
  it.each(listTemplates().map((t) => t.key))('%s: writes the draft and pages, which assemble into a spec that only lacks facts and real copy', async (key) => {
    const res = await post({ name: 'Avery for Senate', templateId: key, candidateName: 'Avery Lee', office: 'State Senate' });
    expect(res.status).toBe(201);
    const { data } = db.website.create.mock.calls[0][0];
    expect(data.templateId).toBe(key);
    expect(data.siteDraft.site).toMatchObject({ name: 'Avery for Senate', candidateName: 'Avery Lee', office: 'State Senate', party: 'DEMOCRAT' });
    expect(data.pages.create[0].path).toBe('/');

    const input = assembleSpecInput({ website: { name: data.name, electionDate: null, siteDraft: data.siteDraft }, org: { partyAffiliation: 'DEMOCRAT' }, pages: data.pages.create });
    const parsed = parseSiteSpec(input);
    // The only error is the compliance line, which comes from settings (PW-110), never a template.
    expect(parsed.ok ? [] : parsed.issues.filter((i) => i.severity === 'error').map((i) => i.path)).toEqual(['chrome.footer.paidForBy']);
    const spec = parseSiteSpec({ ...input, chrome: { ...(input.chrome as object), footer: { variant: 'standard', paidForBy: 'Paid for by Avery for Senate' } } });
    expect(spec.ok).toBe(true);
    if (spec.ok) expect(findPlaceholders(spec.spec).length).toBeGreaterThan(0);
  });

  it('keeps nav labels through the draft', async () => {
    await post({ name: 'A', templateId: 'modern-campaign' });
    const { data } = db.website.create.mock.calls[0][0];
    const input = assembleSpecInput({ website: { name: 'A', electionDate: null, siteDraft: data.siteDraft }, org: { partyAffiliation: null }, pages: data.pages.create });
    expect((input.pages as Array<{ slug: string; navLabel?: string }>).find((p) => p.slug === 'about')?.navLabel).toBe('About');
  });

  it('uses the chosen direction, or the template default', async () => {
    await post({ name: 'A', templateId: 'grassroots', direction: 'hometown' });
    await post({ name: 'B', templateId: 'grassroots' });
    expect(db.website.create.mock.calls[0][0].data.siteDraft.theme.direction).toBe('hometown');
    expect(db.website.create.mock.calls[1][0].data.siteDraft.theme.direction).toBe('bold-grassroots');
  });

  it('applies a parent lock and refuses a conflicting direction', async () => {
    ancestry(['state']);
    await post({ name: 'A', templateId: 'grassroots' });
    expect(db.website.create.mock.calls[0][0].data.siteDraft.theme).toMatchObject({ direction: 'civic-classic', brand: '#123456' });

    const res = await post({ name: 'B', templateId: 'grassroots', direction: 'hometown' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: 'design_locked' });
    expect(db.website.create).toHaveBeenCalledTimes(1);
  });

  it('requires a known template and a known direction', async () => {
    expect((await post({ name: 'A' })).status).toBe(400);
    expect((await post({ name: 'A', templateId: 'nope' })).status).toBe(400);
    expect((await post({ name: 'A', templateId: 'grassroots', direction: 'brutalist' })).status).toBe(400);
    expect(db.website.create).not.toHaveBeenCalled();
  });
});

describe('create with build: true (PW-203)', () => {
  const admit = admitRun as jest.Mock;

  it('refuses a slug a deleted or renamed site still holds, and skips it when deriving one (SEO-43)', async () => {
    db.siteTombstone.findUnique.mockImplementation(async (q: { where: { key: string } }) =>
      q.where.key === 'slug:held' ? { websiteId: 'gone', holdUntil: new Date(Date.now() + 86_400_000) } : null,
    );
    expect((await post({ name: 'A', templateId: 'grassroots', slug: 'held' })).status).toBe(409);
    expect(db.website.create).not.toHaveBeenCalled();
    expect((await post({ name: 'Held', templateId: 'grassroots' })).status).toBe(201);
    expect(db.website.create.mock.calls[0][0].data.slug).toMatch(/^held-[0-9a-f]{6}$/);
  });

  it('BILL-7: refuses a site past the plan’s count, under the org lock, and creates nothing', async () => {
    const { entitlements } = jest.requireMock('@/lib/billing/entitlements') as { entitlements: jest.Mock };
    entitlements.mockResolvedValueOnce(require('../billing/helpers').starterEntitlements());
    db.website.count.mockResolvedValueOnce(1);
    const res = await post({ name: 'Second', templateId: 'grassroots' });
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({
      error: 'Your Starter plan allows 1 campaign website, and this would go past it.',
      reason: 'plan_limit',
      upgrade: { limit: 'sites', needs: 'growth' },
    });
    expect(db.website.count).toHaveBeenCalledWith({ where: { organizationId: 'campaign', archivedAt: null } });
    expect(db.$executeRaw).toHaveBeenCalled();
    expect(db.website.create).not.toHaveBeenCalled();
  });

  it('does not start a run unless asked', async () => {
    expect((await post({ name: 'A', templateId: 'grassroots' })).status).toBe(201);
    expect(admit).not.toHaveBeenCalled();
  });

  it('starts the first run and answers 202 with its id', async () => {
    admit.mockResolvedValueOnce({ ok: true, runId: 'wrun_1' });
    const res = await post({ name: 'A', templateId: 'grassroots', build: true });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ id: 'w1', runId: 'wrun_1' });
    expect(admit).toHaveBeenCalledWith({
      websiteId: 'w1',
      organizationId: 'campaign',
      actorUserId: 'u1',
      mode: 'initial',
      source: 'create',
    });
  });

  it('still creates the site when the run is refused, and says why', async () => {
    admit.mockResolvedValueOnce({ ok: false, status: 429, reason: 'llm_budget_exceeded', error: 'over budget' });
    const res = await post({ name: 'A', templateId: 'grassroots', build: true });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ id: 'w1', build: { reason: 'llm_budget_exceeded' } });
  });

  it('reports start_failed when admission throws', async () => {
    admit.mockRejectedValueOnce(new Error('db down'));
    const res = await post({ name: 'A', templateId: 'grassroots', build: true });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ build: { reason: 'start_failed' } });
  });
});
