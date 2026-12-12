/**
 * BILL: an entitlements value for tests of code that reads it: by default an
 * existing org on the comped legacy plan, with today's builds and model budget.
 */
import type { Entitlements } from '@/lib/billing/entitlements';

export function fakeEntitlements(over: Partial<Entitlements> = {}): Entitlements {
  return {
    organizationId: 'o1',
    payerOrgId: over.organizationId ?? 'o1',
    plan: { key: 'legacy', name: 'Legacy', priceUsdMonthly: null, selfServe: false },
    status: 'COMPED',
    standing: 'good',
    enforce: false,
    limits: { sites: null, customDomains: null, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, storageBytes: null },
    features: { crmSync: true, photoCutouts: true, whiteLabel: true, childOrgs: true, customComponents: true },
    pool: null,
    compedUntil: null,
    graceEndsAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pendingPlanKey: null,
    defaulted: false,
    ended: false,
    ...over,
  };
}

/** The plan catalogue as the Phase 1 migration seeds it (billing_plans rows). */
export const SEEDED_PLAN_ROWS = [
  {
    key: 'legacy', name: 'Legacy', priceUsdMonthly: null, selfServe: false, active: true, sortOrder: 0,
    limits: { sites: null, customDomains: null, storageBytes: null, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500 },
    features: { crmSync: true, photoCutouts: true, whiteLabel: true, childOrgs: true, customComponents: true },
  },
  {
    key: 'starter', name: 'Starter', priceUsdMonthly: 99, selfServe: true, active: true, sortOrder: 1,
    limits: { sites: 1, customDomains: 0, buildsPerMonth: 20, llmBudgetUsdPerMonth: 100, storageBytes: 2147483648 },
    features: { crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false, customComponents: false },
  },
  {
    key: 'growth', name: 'Growth', priceUsdMonthly: 299, selfServe: true, active: true, sortOrder: 2,
    limits: { sites: 5, customDomains: 5, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, storageBytes: 10737418240 },
    features: { crmSync: true, photoCutouts: true, whiteLabel: false, childOrgs: false, customComponents: false },
  },
  {
    key: 'enterprise', name: 'Enterprise', priceUsdMonthly: null, selfServe: false, active: true, sortOrder: 3,
    limits: { sites: null, customDomains: null, buildsPerMonth: 200, llmBudgetUsdPerMonth: 2000, storageBytes: 107374182400 },
    features: { crmSync: true, photoCutouts: true, whiteLabel: true, childOrgs: true, customComponents: true },
  },
];

/** An org on Starter, paying, in good standing. */
export function starterEntitlements(over: Partial<Entitlements> = {}): Entitlements {
  const starter = SEEDED_PLAN_ROWS[1];
  return fakeEntitlements({
    plan: { key: 'starter', name: 'Starter', priceUsdMonthly: 99, selfServe: true },
    status: 'ACTIVE',
    limits: { ...starter.limits },
    features: { ...starter.features },
    ...over,
  });
}

/** An org whose plan has lapsed, with payment enforced or not. */
export function lapsedEntitlements(enforce: boolean, over: Partial<Entitlements> = {}): Entitlements {
  return fakeEntitlements({ status: 'CANCELED', standing: 'lapsed', enforce, ...over });
}
