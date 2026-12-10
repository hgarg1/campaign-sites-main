/**
 * BILL-5 (docs/BILLING_PLAN.md): an org's plan beside what it has used of each
 * limit, for the Usage page and the admin billing tab. The counts are the ones the
 * plan's limits mean: sites not archived; custom domains a tenant connected (an
 * apex and its www count once), not being removed or retired; stored media; and
 * this month's builds and model spend (calendar month, UTC), as admission counts
 * them, pooled when orgs are billed together.
 */
import { prisma } from '@/lib/database';
import { monthlyUsage } from '@/lib/billing/budget';
import type { BillingStatus } from '@prisma/client';
import { entitlements, type Entitlements, type Limits, type Standing } from '@/lib/billing/entitlements';

export type LimitUse = { [K in keyof Limits]: number };

export interface PlanUsage {
  plan: { key: string; name: string; priceUsdMonthly: number | null };
  /** Whether payment is enforced yet (billing.enforce). */
  enforce: boolean;
  standing: Standing;
  /** True when an organization above pays for this one. */
  billedThrough: boolean;
  limits: Limits;
  used: LimitUse;
  /**
   * Orgs billed together: the payer and every org billed through it, their shared
   * builds and budget and what all of them used. orgCount includes the payer.
   */
  pool: { orgCount: number; buildsPerMonth: number | null; llmBudgetUsdPerMonth: number | null; runs: number; spentUsd: number } | null;
  /** The account's details: null unless the viewer may see them (see `view`). */
  account: {
    status: BillingStatus;
    compedUntil: string | null;
    graceEndsAt: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    pendingPlanKey: string | null;
  } | null;
}

export async function sitesUsed(organizationId: string): Promise<number> {
  return prisma.website.count({ where: { organizationId, archivedAt: null } });
}

/** Custom domains the org connected: the redirecting half of an apex/www pair is not one more. */
export async function customDomainsUsed(organizationId: string): Promise<number> {
  const rows = await prisma.siteDomain.findMany({
    where: { website: { organizationId }, status: { notIn: ['REMOVING', 'RETIRED'] } },
    select: { verification: true },
    take: 5000,
  });
  return rows.filter((r) => {
    const v = r.verification as { redirectTo?: unknown } | null;
    return !(v && typeof v === 'object' && typeof v.redirectTo === 'string' && v.redirectTo);
  }).length;
}

export async function storageUsed(organizationId: string): Promise<number> {
  const agg = await prisma.siteAsset.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } });
  return Number(agg._sum.sizeBytes ?? 0);
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * `view`:
 * - 'admin': everything (system admins, billing:read).
 * - 'manager': an OWNER or ADMIN of the org (B7). Gets the account details and price,
 *   unless an organization above pays: that account is the payer's, not theirs.
 * - 'member': any other member. Plan name, standing and usage only.
 */
export type PlanUsageView = 'admin' | 'manager' | 'member';

export async function planUsage(organizationId: string, view: PlanUsageView, ent?: Entitlements): Promise<PlanUsage> {
  const e = ent ?? (await entitlements(organizationId));
  const [sites, customDomains, storageBytes, month, pool] = await Promise.all([
    sitesUsed(organizationId),
    customDomainsUsed(organizationId),
    storageUsed(organizationId),
    monthlyUsage(organizationId),
    e.pool ? monthlyUsage(e.pool.orgIds, new Date(), 'pool') : Promise.resolve(null),
  ]);
  const billedThrough = e.payerOrgId !== organizationId;
  const detail = view === 'admin' || (view === 'manager' && !billedThrough);
  return {
    plan: { key: e.plan.key, name: e.plan.name, priceUsdMonthly: detail ? e.plan.priceUsdMonthly : null },
    enforce: e.enforce,
    standing: e.standing,
    billedThrough,
    limits: e.limits,
    used: { sites, customDomains, storageBytes, buildsPerMonth: month.runs, llmBudgetUsdPerMonth: month.spentUsd },
    pool:
      e.pool && pool
        ? {
            orgCount: e.pool.members,
            buildsPerMonth: e.pool.buildsPerMonth,
            llmBudgetUsdPerMonth: e.pool.llmBudgetUsdPerMonth,
            runs: pool.runs,
            spentUsd: pool.spentUsd,
          }
        : null,
    account: detail
      ? {
          status: e.status,
          compedUntil: iso(e.compedUntil),
          graceEndsAt: iso(e.graceEndsAt),
          currentPeriodEnd: iso(e.currentPeriodEnd),
          cancelAtPeriodEnd: e.cancelAtPeriodEnd,
          pendingPlanKey: e.pendingPlanKey,
        }
      : null,
  };
}
