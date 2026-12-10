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
    features: { crmSync: true, photoCutouts: true, whiteLabel: true, childOrgs: true },
    pool: null,
    compedUntil: null,
    graceEndsAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pendingPlanKey: null,
    defaulted: false,
    ...over,
  };
}
