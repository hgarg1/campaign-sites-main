/**
 * @jest-environment node
 *
 * BILL-7: the gates of the enforcement table. Each refuses with 402
 * `{ error, reason, upgrade }` naming the cheapest plan that allows the action;
 * a plan with every feature is never refused; a counted limit is checked under
 * the org's lock with the insert; only a lapsed standing is relaxed while
 * payment is not enforced; publishing is gated only on Free (B14).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freeEntitlements, lapsedEntitlements, SEEDED_PLAN_ROWS, starterEntitlements } from './helpers';

const db = {
  billingPlan: { findMany: jest.fn(async () => SEEDED_PLAN_ROWS) },
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  $executeRaw: jest.fn(async () => 1),
  $queryRaw: jest.fn(async () => [{ n: 0 }]),
  website: { count: jest.fn(async () => 0) },
  siteAsset: { aggregate: jest.fn(async () => ({ _sum: { sizeBytes: 0 } })), create: jest.fn(async () => ({ id: 'a1' })) },
  organization: { findUnique: jest.fn(), create: jest.fn(async () => ({ id: 'child1' })) },
  organizationMember: { create: jest.fn(async () => ({})) },
  organizationIntegration: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
  integration: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/runtime-config', () => ({ ...jest.requireActual('@/lib/runtime-config'), isDatabaseEnabled: () => true }));
const mockEntitlements = jest.fn();
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
jest.mock('@/lib/website-access', () => ({
  authorizeWebsiteRequest: jest.fn(async () => ({ ok: true, userId: 'u1', website: { id: 'w1', organizationId: 'o1' } })),
}));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  writeAuditLog: jest.fn(),
  getAuthUserId: jest.fn(async () => 'u1'),
  verifyOrgAdmin: jest.fn(async () => true),
  verifyOrgOwner: jest.fn(async () => true),
  verifyOrgAccess: jest.fn(async () => true),
  enforceSystemPolicy: jest.fn(async () => null),
}));
jest.mock('@/lib/org-integrations', () => ({
  ...jest.requireActual('@/lib/org-integrations'),
  orgAccess: jest.fn(async () => ({ ok: true, userId: 'u1' })),
  sealOrgConfig: jest.fn(() => ({ sealed: true })),
}));
jest.mock('@/lib/integration-health', () => ({ ...jest.requireActual('@/lib/integration-health'), startHealthCheck: jest.fn() }));
jest.mock('@/lib/ancestry', () => ({ insertAncestry: jest.fn(), removeAncestry: jest.fn(), getOrgDepth: jest.fn(async () => 1), getDescendantIds: jest.fn(async () => []) }));
jest.mock('@/lib/governance', () => ({ ...jest.requireActual('@/lib/governance'), getSystemConfigValue: jest.fn(async (_k: string, d: unknown) => d) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/site-media', () => ({
  ...jest.requireActual('@/lib/site-media'),
  processUpload: jest.fn(async () => ({ mimeType: 'image/webp', width: 10, height: 10, hasAlpha: false, sizeBytes: 5000, sha256: 'x', data: Buffer.from('x') })),
}));

import { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { componentPlan, componentPlans, effectiveWhiteLabel, featureGate, isCrmProvider, refusalResponse, withinLimit } from '@/lib/billing/gates';
import { requireLimit } from '@/lib/billing/entitlements';
import { POST as addCoParent } from '@/app/api/tenant/[orgId]/owners/route';
import { executeAction } from '@/lib/governance';
import { POST as createChild } from '@/app/api/tenant/[orgId]/children/route';
import { POST as upload } from '@/app/api/tenant/[orgId]/websites/[websiteId]/media/route';
import { POST as connectOrg } from '@/app/api/tenant/[orgId]/integrations/route';
import { PATCH as patchOrg } from '@/app/api/tenant/[orgId]/integrations/[integrationId]/route';
import { POST as connectSite } from '@/app/api/tenant/[orgId]/websites/[websiteId]/integrations/route';
import { PATCH as patchSite } from '@/app/api/tenant/[orgId]/websites/[websiteId]/integrations/[integrationId]/route';
import { fakeEntitlements } from './helpers';

const json = (body: unknown, method = 'POST') =>
  new NextRequest('https://campaign-sites.com/api/x', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const saved = { ...process.env };
let parent: { id: string; canCreateChildren: boolean; maxChildDepth: number | null };

beforeEach(() => {
  jest.clearAllMocks();
  mockEntitlements.mockResolvedValue(fakeEntitlements());
  process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
  parent = { id: 'o1', canCreateChildren: true, maxChildDepth: null };
  db.organization.findUnique.mockImplementation(async ({ where }: { where: { id?: string } }) => (where.id ? parent : null));
  db.organizationIntegration.create.mockImplementation(async ({ data }) => ({ id: 'oi1', createdAt: new Date(), updatedAt: new Date(), ...data }));
  db.organizationIntegration.update.mockImplementation(async ({ data }) => ({ id: 'oi1', provider: 'hubspot', createdAt: new Date(), updatedAt: new Date(), config: {}, ...data }));
  db.integration.create.mockImplementation(async ({ data }) => ({ id: 'i1', createdAt: new Date(), updatedAt: new Date(), ...data }));
  db.integration.update.mockImplementation(async ({ data }) => ({ id: 'i1', websiteId: 'w1', provider: 'salesforce', type: 'CRM', config: {}, createdAt: new Date(), updatedAt: new Date(), ...data }));
});
afterAll(() => {
  process.env = saved;
});

describe('withinLimit', () => {
  const create = jest.fn(async () => 'made');
  const sites = (used: number, adding = 1) => ({ limit: 'sites' as const, used: async () => used, adding });

  it('on an unlimited plan (Enterprise) creates without counting or locking', async () => {
    const used = jest.fn(async () => 999);
    expect(await withinLimit('o1', { limit: 'sites', used, adding: 1 }, create)).toEqual({ ok: true, value: 'made' });
    expect(used).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it('counts under the org lock, then creates while there is room', async () => {
    mockEntitlements.mockResolvedValue(fakeEntitlements({ limits: { ...fakeEntitlements().limits, sites: 5 } }));
    expect(await withinLimit('o1', sites(4), create)).toEqual({ ok: true, value: 'made' });
    const [strings, cls, org] = db.$executeRaw.mock.calls[0] as unknown as [string[], number, string];
    expect(strings.join('?')).toContain('pg_advisory_xact_lock(');
    expect([cls, org]).toEqual([7_310_002, 'o1']);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('refuses at the limit, naming the cheapest plan with more, and creates nothing', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    const r = await withinLimit('o1', sites(1), create);
    expect(r).toMatchObject({ ok: false, status: 402, reason: 'plan_limit', upgrade: { limit: 'sites', needs: 'growth' } });
    expect((r as { error: string }).error).toBe('Your Starter plan allows 1 campaign website, and this would go past it.');
    expect(create).not.toHaveBeenCalled();
  });

  it('never refuses a change that adds nothing (an existing domain attached again)', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    expect(await withinLimit('o1', { limit: 'customDomains', used: async () => 3, adding: 0 }, create)).toEqual({ ok: true, value: 'made' });
  });

  it('a limit of 0 says the plan does not include it', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    const r = await withinLimit('o1', { limit: 'customDomains', used: async () => 0, adding: 1 }, create);
    expect(r).toMatchObject({ reason: 'plan_limit', error: 'Your Starter plan doesn’t include custom domains.', upgrade: { limit: 'customDomains', needs: 'growth' } });
  });
});

describe('featureGate', () => {
  it('allows Enterprise, and refuses Starter naming the plan that has it', async () => {
    expect(await featureGate('o1', 'crmSync')).toBeNull();
    mockEntitlements.mockResolvedValue(starterEntitlements());
    expect(await featureGate('o1', 'crmSync')).toMatchObject({ status: 402, reason: 'plan_feature', upgrade: { feature: 'crmSync', needs: 'growth' } });
    expect(await featureGate('o1', 'childOrgs')).toMatchObject({ upgrade: { feature: 'childOrgs', needs: 'enterprise' } });
  });

  it('paid work needs paid standing once payment is enforced; before that it is logged and allowed', async () => {
    mockEntitlements.mockResolvedValue(lapsedEntitlements(true));
    expect(await featureGate('o1', 'photoCutouts', { spends: 'photo cut-out' })).toMatchObject({ status: 402, reason: 'billing_lapsed' });
    mockEntitlements.mockResolvedValue(lapsedEntitlements(false));
    expect(await featureGate('o1', 'photoCutouts', { spends: 'photo cut-out' })).toBeNull();
    expect(logger.info).toHaveBeenCalledWith('Billing would refuse: not paid', 'billing', expect.objectContaining({ action: 'photo cut-out' }));
  });

  it('features apply whether or not payment is enforced', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements({ enforce: false }));
    expect(await featureGate('o1', 'photoCutouts')).toMatchObject({ reason: 'plan_feature' });
  });

  it('B14: paid work on Free is refused as free_plan, enforced or not, naming Starter', async () => {
    for (const enforce of [true, false]) {
      mockEntitlements.mockResolvedValue(freeEntitlements({ enforce }));
      expect(await featureGate('o1', 'photoCutouts', { spends: 'photo cut-out' })).toMatchObject({
        status: 402,
        reason: 'free_plan',
        upgrade: { needs: 'starter' },
        error: 'You’re on the Free plan, which is for drafts: making a photo cut-out needs a paid plan.',
      });
    }
    // A feature Free lacks, with nothing spent, is the plan's feature refusal.
    expect(await featureGate('o1', 'crmSync')).toMatchObject({ reason: 'plan_feature', upgrade: { needs: 'growth' } });
  });
});

describe('CRM providers and white label', () => {
  it('gates Salesforce and HubSpot however they are spelled, never fundraising integrations', () => {
    expect(isCrmProvider(' HubSpot ')).toBe(true);
    expect(isCrmProvider('salesforce')).toBe(true);
    expect(isCrmProvider('actblue')).toBe(false);
    expect(isCrmProvider('anedot')).toBe(false);
    expect(isCrmProvider(undefined)).toBe(false);
  });

  it('white label is on only when the admin switched it on and the plan includes it', async () => {
    expect(await effectiveWhiteLabel('o1', true)).toBe(true);
    expect(await effectiveWhiteLabel('o1', false)).toBe(false);
    mockEntitlements.mockResolvedValue(starterEntitlements());
    expect(await effectiveWhiteLabel('o1', true)).toBe(false);
  });
});

describe('what a refusal names', () => {
  it('never names the org’s own plan as the one that helps, even when an override lowered its figure', async () => {
    const lowered = starterEntitlements({ limits: { ...starterEntitlements().limits, sites: 0 } });
    expect(await requireLimit(lowered, 'sites', 0, 1)).toMatchObject({ upgrade: { limit: 'sites', needs: 'growth' } });
  });

  it('never suggests a cheaper plan: an Enterprise org with a lowered figure is told no plan has more', async () => {
    const ent = fakeEntitlements({
      plan: { key: 'enterprise', name: 'Enterprise', priceUsdMonthly: null, selfServe: false },
      limits: { ...fakeEntitlements().limits, sites: 3 },
    });
    expect(await requireLimit(ent, 'sites', 3, 1)).toMatchObject({ upgrade: { limit: 'sites', needs: null } });
  });

  it('says when the plan is a payer’s, so the prompt can say who would change it', async () => {
    const child = starterEntitlements({ payerOrgId: 'party' });
    const refused = await requireLimit(child, 'sites', 1, 1);
    expect(refused).toMatchObject({ billedThrough: true });
    expect(await refusalResponse(refused!).json()).toMatchObject({ reason: 'plan_limit', billedThrough: true });
    expect(await requireLimit(starterEntitlements(), 'sites', 1, 1)).not.toHaveProperty('billedThrough');
  });
});

describe('gated routes', () => {
  it('a governance proposal to add a parent fails the same way when its plan has no child organizations', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    const proposal = { id: 'p1', actionType: 'ADD_PARENT', childOrgId: 'o2', actionPayload: { parentOrgId: 'o1' }, initiatorUserId: 'u1', resolvedReason: null };
    await expect(executeAction(proposal as never)).rejects.toThrow('That organization can’t take on child organizations.');
  });

  it('a new co-parent’s plan must include child organizations, without naming the plan', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    const refused = await addCoParent(json({ parentOrgId: 'o1' }), { params: { orgId: 'o2' } });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe('That organization can’t take on child organizations.');
  });

  it('a child organization needs the admin permission first, then the plan', async () => {
    const params = { params: { orgId: 'o1' } };
    expect((await createChild(json({ name: 'Ward 5', slug: 'ward-5' }), params)).status).toBe(201);

    mockEntitlements.mockResolvedValue(starterEntitlements());
    const refused = await createChild(json({ name: 'Ward 5', slug: 'ward-5' }), params);
    expect(refused.status).toBe(402);
    expect(await refused.json()).toEqual({
      error: 'Your Starter plan doesn’t include organizations under yours.',
      reason: 'plan_feature',
      upgrade: { feature: 'childOrgs', needs: 'enterprise' },
    });

    parent = { id: 'o1', canCreateChildren: false, maxChildDepth: null };
    expect((await createChild(json({ name: 'Ward 5', slug: 'ward-5' }), params)).status).toBe(403);
    expect(db.organization.create).toHaveBeenCalledTimes(1);
  });

  it('an upload past the plan’s storage is refused with nothing stored', async () => {
    const form = () => {
      const f = new FormData();
      f.set('file', new File([new Uint8Array(10)], 'p.jpg', { type: 'image/jpeg' }));
      f.set('kind', 'landscape');
      f.set('alt', 'A rally');
      return new NextRequest('https://campaign-sites.com/api/x', { method: 'POST', body: f });
    };
    const params = { params: { orgId: 'o1', websiteId: 'w1' } };
    mockEntitlements.mockResolvedValue(starterEntitlements());
    db.siteAsset.aggregate.mockResolvedValue({ _sum: { sizeBytes: 2147483648 - 4000 } });
    const refused = await upload(form(), params);
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ reason: 'plan_limit', upgrade: { limit: 'storageBytes', needs: 'growth' } });
    expect(db.siteAsset.create).not.toHaveBeenCalled();
    expect(db.siteAsset.aggregate).toHaveBeenCalledWith({ where: { organizationId: 'o1' }, _sum: { sizeBytes: true } });

    db.siteAsset.aggregate.mockResolvedValue({ _sum: { sizeBytes: 1000 } });
    expect((await upload(form(), params)).status).toBe(201);
    expect(db.siteAsset.create).toHaveBeenCalledTimes(1);
  });

  it('connecting Salesforce or HubSpot needs CRM sync, at the org or on one site; ActBlue never does', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    const org = { params: { orgId: 'o1' } };
    const site = { params: { orgId: 'o1', websiteId: 'w1' } };

    const r1 = await connectOrg(json({ type: 'CRM', provider: 'HubSpot', config: {} }), org);
    expect(r1.status).toBe(402);
    expect(await r1.json()).toMatchObject({ reason: 'plan_feature', upgrade: { feature: 'crmSync', needs: 'growth' } });
    expect((await connectSite(json({ type: 'CRM', provider: 'Salesforce' }), site)).status).toBe(402);
    expect(db.organizationIntegration.create).not.toHaveBeenCalled();
    expect(db.integration.create).not.toHaveBeenCalled();

    expect((await connectOrg(json({ type: 'FUNDRAISING', provider: 'actblue', config: {} }), org)).status).toBe(201);
    expect((await connectSite(json({ type: 'FUNDRAISING', provider: 'actblue' }), site)).status).toBe(201);
  });

  it('switching a CRM back on is connecting it; switching it off, or other changes, are never refused', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    db.organizationIntegration.findFirst.mockResolvedValue({ id: 'oi1', organizationId: 'o1', provider: 'hubspot', isActive: false, config: {} });
    db.integration.findFirst.mockResolvedValue({ id: 'i1', websiteId: 'w1', provider: 'salesforce', type: 'CRM', isActive: false, config: {} });

    const orgParams = { params: { orgId: 'o1', integrationId: 'oi1' } };
    const siteParams = { params: { orgId: 'o1', websiteId: 'w1', integrationId: 'i1' } };
    expect((await patchOrg(json({ isActive: true }, 'PATCH'), orgParams)).status).toBe(402);
    expect((await patchSite(json({ isActive: true }, 'PATCH'), siteParams)).status).toBe(402);
    expect(db.organizationIntegration.update).not.toHaveBeenCalled();
    expect(db.integration.update).not.toHaveBeenCalled();

    db.organizationIntegration.findFirst.mockResolvedValue({ id: 'oi1', organizationId: 'o1', provider: 'hubspot', isActive: true, config: {} });
    expect((await patchOrg(json({ isActive: false }, 'PATCH'), orgParams)).status).toBe(200);
  });
});

describe('never gated', () => {
  const read = (p: string) => readFileSync(join(__dirname, '../../app/api/tenant/[orgId]/websites/[websiteId]', p), 'utf8');
  it.each(['unpublish/route.ts', 'releases/route.ts', 'releases/[releaseId]/approve/route.ts', 'releases/[releaseId]/preview/route.ts'])(
    '%s does not read the plan: approving, previewing and unpublishing work whatever the billing',
    (p) => {
      const src = read(p);
      expect(src).not.toMatch(/billing|entitlements/);
    },
  );

  it('publish/route.ts reads the plan only to refuse Free (B14): a lapsed or ended plan still publishes and rolls back', () => {
    const src = read('publish/route.ts');
    expect(src).toContain('const free = await publishRefusal(params.orgId);');
    expect(src).not.toMatch(/requirePaidStanding|requireFeature|requireLimit|standing/);
  });
});

describe('componentPlan (BILL-20, B12)', () => {
  it('Enterprise includes a new component; nothing to show the tenant', async () => {
    mockEntitlements.mockResolvedValue(fakeEntitlements());
    expect(await componentPlan('o1')).toEqual({ included: true, planName: 'Enterprise', ended: false, refusal: null });
  });

  it('on Starter the request still goes to staff; the tenant is told it is quoted, and which plan includes it', async () => {
    mockEntitlements.mockResolvedValue(starterEntitlements());
    const p = await componentPlan('o1');
    expect(p).toMatchObject({ included: false, planName: 'Starter' });
    expect(p.refusal).toEqual({
      error: 'Building a new section isn’t included in your Starter plan. Platform staff will still look at your request and can quote a one-off build.',
      reason: 'plan_feature',
      upgrade: { feature: 'customComponents', needs: 'enterprise' },
    });
  });

  it('a plan that ended says so; an org paid for by another says only that org can change it', async () => {
    mockEntitlements.mockResolvedValue(fakeEntitlements({ ended: true, features: { ...fakeEntitlements().features, customComponents: false } }));
    expect((await componentPlan('o1')).refusal?.error).toMatch(/^Your Enterprise plan has ended, so building a new section isn’t included\./);
    mockEntitlements.mockResolvedValue(starterEntitlements({ payerOrgId: 'p1' }));
    expect((await componentPlan('o1')).refusal).toMatchObject({ billedThrough: true });
  });

  it('componentPlans answers for each org once, and leaves out one it could not read', async () => {
    mockEntitlements.mockResolvedValueOnce(fakeEntitlements()).mockRejectedValueOnce(new Error('db down'));
    const m = await componentPlans(['o1', 'o1', 'o2']);
    expect(mockEntitlements).toHaveBeenCalledTimes(2);
    expect([...m.values()]).toEqual([true]);
  });
});
