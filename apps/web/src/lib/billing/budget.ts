/**
 * BILL-5 (docs/BILLING_PLAN.md): the month's build quota and model budget come from
 * the org's plan. An org billed through a payer is checked twice: its own share
 * (the plan's figures, or an override capping its share) and the payer's pool.
 * Months are calendar months (UTC), as usage counts them.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import type { Entitlements } from '@/lib/billing/entitlements';

export interface MonthUsage {
  runs: number;
  spentUsd: number;
}

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** "2026-12": the UTC month, as billing_usage_carry keys it. */
export const monthKey = (now = new Date()) => now.toISOString().slice(0, 7);

const RUN = { stage: 'BUILDER' as const, status: { not: 'CANCELLED' as const } };

/**
 * Runs started this month (one BUILDER row per run, cancelled ones not counted) and
 * the model spend recorded on all their stages, editor actions included, for one org
 * or a payer's pool of orgs; plus what deleted sites had used this month.
 */
/**
 * Which carried months count: an org's own use is its sites (live and deleted this month);
 * a pool's also has the months of orgs that left it (B6).
 */
export type UsageScope = 'own' | 'pool';
const carryKinds = (scope: UsageScope) => (scope === 'pool' ? { in: ['site', 'member'] } : 'site');

/**
 * The client a spend read goes through. Inside a transaction, pass its `tx`: the
 * transaction holds the function's only connection (connection_limit=1 on Vercel),
 * so a read through `prisma` would wait for it until the transaction times out.
 */
export type SpendDb = Pick<Prisma.TransactionClient, 'buildJob' | 'billingUsageCarry'>;

export async function monthlyUsage(organizationIds: string | string[], now = new Date(), scope: UsageScope = 'own', db: SpendDb = prisma): Promise<MonthUsage> {
  const since = monthStart(now);
  const organizationId = Array.isArray(organizationIds) ? { in: organizationIds } : organizationIds;
  const jobs = { website: { organizationId }, createdAt: { gte: since } };
  const [runs, spend, carried] = await Promise.all([
    db.buildJob.count({ where: { ...jobs, ...RUN } }),
    db.buildJob.aggregate({ where: jobs, _sum: { costUsd: true } }),
    db.billingUsageCarry.aggregate({ where: { organizationId, month: monthKey(now), kind: carryKinds(scope) }, _sum: { runs: true, costUsd: true } }),
  ]);
  return {
    runs: runs + (carried._sum.runs ?? 0),
    spentUsd: Number(spend._sum.costUsd ?? 0) + Number(carried._sum.costUsd ?? 0),
  };
}

/** This month's model spend alone (editor AI checks need no run count), carried spend included. */
export async function monthlySpendUsd(organizationIds: string | string[], now = new Date(), scope: UsageScope = 'own', db: SpendDb = prisma): Promise<number> {
  const organizationId = Array.isArray(organizationIds) ? { in: organizationIds } : organizationIds;
  const [spend, carried] = await Promise.all([
    db.buildJob.aggregate({ where: { website: { organizationId }, createdAt: { gte: monthStart(now) } }, _sum: { costUsd: true } }),
    db.billingUsageCarry.aggregate({ where: { organizationId, month: monthKey(now), kind: carryKinds(scope) }, _sum: { costUsd: true } }),
  ]);
  return Number(spend._sum.costUsd ?? 0) + Number(carried._sum.costUsd ?? 0);
}

/**
 * Before a site is deleted (its build jobs go with it), keep this month's runs and
 * spend on the org, so deleting a site does not reset the plan's monthly caps.
 * Run it in the transaction that deletes the site.
 */
export async function carryWebsiteUsage(
  tx: Prisma.TransactionClient,
  site: { id: string; organizationId: string },
  now = new Date(),
): Promise<void> {
  const scope = { websiteId: site.id, createdAt: { gte: monthStart(now) } };
  const [runs, spend] = await Promise.all([
    tx.buildJob.count({ where: { ...scope, ...RUN } }),
    tx.buildJob.aggregate({ where: scope, _sum: { costUsd: true } }),
  ]);
  const costUsd = spend._sum.costUsd ?? new Prisma.Decimal(0);
  if (runs === 0 && costUsd.isZero()) return;
  await tx.billingUsageCarry.upsert({
    where: { organizationId_month_kind: { organizationId: site.organizationId, month: monthKey(now), kind: 'site' } },
    create: { organizationId: site.organizationId, month: monthKey(now), kind: 'site', runs, costUsd },
    update: { runs: { increment: runs }, costUsd: { increment: costUsd } },
  });
}

/**
 * When an org stops being paid for (its link ends, or it is no longer below its payer),
 * what it ran and spent this month while in the pool stays in the payer's month, so
 * leaving does not hand the pool back its budget. Run it before the link is cleared.
 * Rejoining in the same month counts that month twice for the payer: the safe side.
 */
export async function carryMemberMonth(
  tx: Prisma.TransactionClient,
  memberOrgId: string,
  payerOrgId: string,
  now = new Date(),
): Promise<MonthUsage> {
  // Through tx: this runs inside the caller's transaction.
  const month = await monthlyUsage(memberOrgId, now, 'own', tx);
  if (month.runs === 0 && month.spentUsd === 0) return month;
  const costUsd = new Prisma.Decimal(month.spentUsd.toFixed(4));
  // Kept as the payer's pool's ("member"), not as the payer's own use.
  await tx.billingUsageCarry.upsert({
    where: { organizationId_month_kind: { organizationId: payerOrgId, month: monthKey(now), kind: 'member' } },
    create: { organizationId: payerOrgId, month: monthKey(now), kind: 'member', runs: month.runs, costUsd },
    update: { runs: { increment: month.runs }, costUsd: { increment: costUsd } },
  });
  return month;
}

export interface BudgetRefusal {
  reason: 'build_quota_exceeded' | 'llm_budget_exceeded';
  error: string;
}

const usd = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

/**
 * `add.runs` is 1 for a build and 0 for an AI action; `add.usd` is what the work
 * is assumed to spend. `kind` words the budget message.
 */
export function budgetRefusal(
  ent: Pick<Entitlements, 'limits' | 'pool'>,
  own: MonthUsage,
  pool: MonthUsage | null,
  add: { runs: number; usd: number; kind: 'build' | 'action' },
): BudgetRefusal | null {
  const builds = ent.limits.buildsPerMonth;
  if (add.runs > 0 && builds !== null && own.runs + add.runs > builds) {
    return { reason: 'build_quota_exceeded', error: `This organization has used its ${builds} builds for the month` };
  }
  const poolBuilds = ent.pool?.buildsPerMonth ?? null;
  if (add.runs > 0 && pool && poolBuilds !== null && pool.runs + add.runs > poolBuilds) {
    return {
      reason: 'build_quota_exceeded',
      error: `The ${poolBuilds} builds a month shared by the organizations billed together with this one are used`,
    };
  }
  const budget = ent.limits.llmBudgetUsdPerMonth;
  if (budget !== null && own.spentUsd + add.usd > budget) {
    return {
      reason: 'llm_budget_exceeded',
      error:
        add.kind === 'build'
          ? `Another build (about ${usd(add.usd)}) would pass this month's ${usd(budget)} model budget`
          : `This organization has used its ${usd(budget)} model budget for the month`,
    };
  }
  const poolBudget = ent.pool?.llmBudgetUsdPerMonth ?? null;
  if (pool && poolBudget !== null && pool.spentUsd + add.usd > poolBudget) {
    return {
      reason: 'llm_budget_exceeded',
      error: `The ${usd(poolBudget)} model budget shared by the organizations billed together with this one is used for the month`,
    };
  }
  return null;
}
