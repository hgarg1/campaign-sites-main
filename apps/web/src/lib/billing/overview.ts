/**
 * BILL-17 (docs/BILLING_PLAN.md): the admin billing overview. Read from our tables only (the
 * webhook keeps them in step with Stripe), so it never waits on Stripe.
 *
 * - Organizations by the plan and status of the account they pay through themselves; those billed
 *   through a payer (B6) and those with no account yet (the default plan) are counted apart.
 * - MRR: what live subscriptions cost a month (a yearly price / 12), from `stripeMonthlyCents`
 *   (the plan's list price for a row synced before it was recorded). Past-due ones count: they
 *   are still owed. Trials and arranged plans do not.
 * - Past due or in grace; plan ended (no paid or arranged plan, grace over); comps and overrides
 *   ending within 30 days; refunds and disputes in 90 days; payers and how many they pay for.
 */
import { Prisma, type BillingStatus } from '@prisma/client';
import { prisma } from '@/lib/database';
import { billedThrough, billingConfig, billingPlans, entitlements, FREE_PLAN } from '@/lib/billing/entitlements';
import { monthKey, monthStart, monthlyUsage } from '@/lib/billing/budget';

const DAY = 86_400_000;
export const ENDING_DAYS = 30;
export const MONEY_EVENTS_DAYS = 90;
const LISTED = 50;

const live = { organization: { deletedAt: null } };

export interface OverviewOrg {
  orgId: string;
  name: string;
  planName: string;
  status: BillingStatus;
  /** Past due: when its grace ends. Ended: when it ended (grace or arrangement), if known. */
  date: string | null;
}

export interface BillingOverview {
  mrrUsd: number;
  paying: number;
  trialing: number;
  plans: Array<{ key: string; name: string; total: number; statuses: Partial<Record<BillingStatus, number>> }>;
  billedThrough: number;
  noAccount: { count: number; planName: string };
  pastDue: { count: number; orgs: OverviewOrg[] };
  ended: { count: number; orgs: OverviewOrg[] };
  /** Arranged plans and overrides ending within 30 days, all of them (the lists stop at 100 each). */
  endingCount: number;
  /** Organizations paying for others, all of them (the list stops at LISTED). */
  payerCount: number;
  compsEnding: Array<{ orgId: string; name: string; planName: string; compReason: string | null; compedUntil: string }>;
  overridesEnding: Array<{ id: string; orgId: string; name: string; reason: string; expiresAt: string }>;
  moneyEvents: Array<{ eventId: string; kind: 'refund' | 'dispute'; orgId: string | null; name: string | null; amountUsd: number | null; at: string }>;
  payers: Array<{ orgId: string; name: string; members: number }>;
}

export async function billingOverview(now = new Date()): Promise<BillingOverview> {
  const soon = new Date(now.getTime() + ENDING_DAYS * DAY);
  const [plans, config] = await Promise.all([billingPlans(), billingConfig()]);
  const planName = (key: string) => plans.get(key)?.name ?? key;

  const pastDueWhere: Prisma.BillingAccountWhereInput = { ...live, OR: [{ status: { in: ['PAST_DUE', 'UNPAID'] } }, { graceEndsAt: { gt: now } }] };
  // Ended: pays for itself, not paying or trialling, no arrangement still running, no grace left.
  // Free (B14) never had a plan to end: it is counted with the plans, as drafts.
  const endedWhere: Prisma.BillingAccountWhereInput = {
    ...live,
    billedByOrgId: null,
    planKey: { not: FREE_PLAN },
    status: { notIn: ['ACTIVE', 'TRIALING'] },
    NOT: { status: 'COMPED', OR: [{ compedUntil: null }, { compedUntil: { gt: now } }] },
    OR: [{ graceEndsAt: null }, { graceEndsAt: { lte: now } }],
  };
  const orgSelect = { organizationId: true, planKey: true, status: true, graceEndsAt: true, compedUntil: true, organization: { select: { name: true } } } as const;

  const compsWhere = { ...live, status: 'COMPED' as const, compedUntil: { gt: now, lte: soon } };
  const overridesWhere = { ...live, revokedAt: null, expiresAt: { gt: now, lte: soon } };
  const [byPlan, through, noAccount, money, pastDueCount, pastDue, endedCount, ended, comps, overrides, events, payerCounts, compsCount, overridesCount] = await Promise.all([
    prisma.billingAccount.groupBy({ by: ['planKey', 'status'], where: { ...live, billedByOrgId: null }, _count: { _all: true } }),
    prisma.billingAccount.count({ where: { ...live, billedByOrgId: { not: null } } }),
    prisma.organization.count({ where: { deletedAt: null, billingAccount: null } }),
    prisma.billingAccount.findMany({
      where: { ...live, billedByOrgId: null, stripeSubscriptionId: { not: null }, status: { in: ['ACTIVE', 'PAST_DUE', 'TRIALING'] } },
      select: { planKey: true, status: true, stripeMonthlyCents: true, enterpriseAmountCents: true, enterpriseInterval: true },
    }),
    prisma.billingAccount.count({ where: pastDueWhere }),
    prisma.billingAccount.findMany({ where: pastDueWhere, select: orgSelect, orderBy: [{ graceEndsAt: { sort: 'asc', nulls: 'last' } }], take: LISTED }),
    prisma.billingAccount.count({ where: endedWhere }),
    prisma.billingAccount.findMany({ where: endedWhere, select: orgSelect, orderBy: { updatedAt: 'desc' }, take: LISTED }),
    prisma.billingAccount.findMany({
      where: compsWhere,
      select: { organizationId: true, planKey: true, compReason: true, compedUntil: true, organization: { select: { name: true } } },
      orderBy: { compedUntil: 'asc' },
      take: 100,
    }),
    prisma.billingOverride.findMany({
      where: overridesWhere,
      select: { id: true, organizationId: true, reason: true, expiresAt: true, organization: { select: { name: true } } },
      orderBy: { expiresAt: 'asc' },
      take: 100,
    }),
    prisma.billingEvent.findMany({
      where: { type: { in: ['charge.refunded', 'charge.dispute.created'] }, processedAt: { gte: new Date(now.getTime() - MONEY_EVENTS_DAYS * DAY) } },
      orderBy: { processedAt: 'desc' },
      take: LISTED,
    }),
    prisma.billingAccount.groupBy({ by: ['billedByOrgId'], where: { ...live, billedByOrgId: { not: null } }, _count: { _all: true } }),
    prisma.billingAccount.count({ where: compsWhere }),
    prisma.billingOverride.count({ where: overridesWhere }),
  ]);

  let mrrCents = 0;
  let paying = 0;
  let trialing = 0;
  for (const a of money) {
    if (a.status === 'TRIALING') {
      trialing++;
      continue;
    }
    paying++;
    // Synced before the amount was kept: the plan's list price, or the Enterprise price our team set.
    const listed = plans.get(a.planKey)?.priceUsdMonthly;
    const offered = a.enterpriseAmountCents !== null ? (a.enterpriseInterval === 'year' ? Math.round(a.enterpriseAmountCents / 12) : a.enterpriseAmountCents) : 0;
    mrrCents += a.stripeMonthlyCents ?? (listed != null ? listed * 100 : offered);
  }

  const rows = new Map<string, BillingOverview['plans'][number]>();
  for (const p of [...plans.values()].sort((a, b) => a.sortOrder - b.sortOrder)) rows.set(p.key, { key: p.key, name: p.name, total: 0, statuses: {} });
  for (const g of byPlan) {
    const row = rows.get(g.planKey) ?? { key: g.planKey, name: g.planKey, total: 0, statuses: {} };
    // Free owes nothing, so its accounts have no status worth a column ("No plan" would be wrong).
    if (g.planKey !== FREE_PLAN) row.statuses[g.status] = (row.statuses[g.status] ?? 0) + g._count._all;
    row.total += g._count._all;
    rows.set(g.planKey, row);
  }

  const toOrg = (a: (typeof pastDue)[number], date: Date | null): OverviewOrg => ({
    orgId: a.organizationId,
    name: a.organization.name,
    planName: planName(a.planKey),
    status: a.status,
    date: date?.toISOString() ?? null,
  });

  const eventOrgIds = [...new Set(events.map((e) => e.organizationId).filter((x): x is string => !!x))];
  const topPayers = payerCounts
    .filter((p): p is typeof p & { billedByOrgId: string } => !!p.billedByOrgId)
    .sort((a, b) => b._count._all - a._count._all)
    .slice(0, LISTED);
  const names = new Map(
    (
      await prisma.organization.findMany({
        where: { id: { in: [...eventOrgIds, ...topPayers.map((p) => p.billedByOrgId)] } },
        select: { id: true, name: true },
      })
    ).map((o) => [o.id, o.name]),
  );

  return {
    mrrUsd: mrrCents / 100,
    paying,
    trialing,
    plans: [...rows.values()].filter((r) => r.total > 0 || plans.get(r.key)?.active),
    billedThrough: through,
    noAccount: { count: noAccount, planName: planName(config.defaultPlan) },
    pastDue: { count: pastDueCount, orgs: pastDue.map((a) => toOrg(a, a.graceEndsAt)) },
    ended: { count: endedCount, orgs: ended.map((a) => toOrg(a, a.graceEndsAt ?? (a.status === 'COMPED' ? a.compedUntil : null))) },
    endingCount: compsCount + overridesCount,
    payerCount: payerCounts.filter((p) => !!p.billedByOrgId).length,
    compsEnding: comps.map((c) => ({ orgId: c.organizationId, name: c.organization.name, planName: planName(c.planKey), compReason: c.compReason, compedUntil: c.compedUntil!.toISOString() })),
    overridesEnding: overrides.map((o) => ({ id: o.id, orgId: o.organizationId, name: o.organization.name, reason: o.reason, expiresAt: o.expiresAt!.toISOString() })),
    moneyEvents: events.map((e) => ({
      eventId: e.eventId,
      kind: e.type === 'charge.refunded' ? 'refund' : 'dispute',
      orgId: e.organizationId,
      name: e.organizationId ? names.get(e.organizationId) ?? null : null,
      amountUsd: e.amountCents === null ? null : e.amountCents / 100,
      at: e.processedAt.toISOString(),
    })),
    payers: topPayers.map((p) => ({ orgId: p.billedByOrgId, name: names.get(p.billedByOrgId) ?? p.billedByOrgId, members: p._count._all })),
  };
}

export interface PayerUsage {
  payer: { orgId: string; name: string; planName: string };
  pool: { runs: number; spentUsd: number; buildsPerMonth: number | null; llmBudgetUsdPerMonth: number | null };
  members: Array<{ orgId: string; name: string; runs: number; spentUsd: number }>;
}

/**
 * BILL-17: this month's use by each organization a payer validly pays for (its own sites, as the
 * pool counts it), and the pool against the payer's plan. Grouped reads, whatever the pool's size.
 */
export async function payerUsage(payerOrgId: string, now = new Date()): Promise<PayerUsage | null> {
  const payer = await prisma.organization.findUnique({ where: { id: payerOrgId }, select: { id: true, name: true, deletedAt: true } });
  if (!payer || payer.deletedAt) return null;
  const ids = await billedThrough(payerOrgId);
  const [ent, pool, orgs] = await Promise.all([
    entitlements(payerOrgId, now),
    monthlyUsage([payerOrgId, ...ids], now, 'pool'),
    ids.length ? prisma.organization.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [],
  ]);
  const used = new Map<string, { runs: number; spentUsd: number }>();
  if (ids.length) {
    const [jobs, carried] = await Promise.all([
      prisma.$queryRaw<Array<{ id: string; runs: bigint; cost: Prisma.Decimal | null }>>`
        SELECT w."organizationId" AS id,
               COUNT(*) FILTER (WHERE j."stage" = 'BUILDER' AND j."status" <> 'CANCELLED') AS runs,
               SUM(j."costUsd") AS cost
        FROM "build_jobs" j JOIN "websites" w ON w.id = j."websiteId"
        WHERE w."organizationId" = ANY(${ids}) AND j."createdAt" >= ${monthStart(now)}
        GROUP BY 1`,
      prisma.billingUsageCarry.groupBy({ by: ['organizationId'], where: { organizationId: { in: ids }, month: monthKey(now), kind: 'site' }, _sum: { runs: true, costUsd: true } }),
    ]);
    for (const j of jobs) used.set(j.id, { runs: Number(j.runs), spentUsd: Number(j.cost ?? 0) });
    for (const c of carried) {
      const u = used.get(c.organizationId) ?? { runs: 0, spentUsd: 0 };
      used.set(c.organizationId, { runs: u.runs + (c._sum.runs ?? 0), spentUsd: u.spentUsd + Number(c._sum.costUsd ?? 0) });
    }
  }
  return {
    payer: { orgId: payer.id, name: payer.name, planName: ent.plan.name },
    pool: { runs: pool.runs, spentUsd: pool.spentUsd, buildsPerMonth: ent.limits.buildsPerMonth, llmBudgetUsdPerMonth: ent.limits.llmBudgetUsdPerMonth },
    members: orgs
      .map((o) => ({ orgId: o.id, name: o.name, ...(used.get(o.id) ?? { runs: 0, spentUsd: 0 }) }))
      .sort((a, b) => b.spentUsd - a.spentUsd || b.runs - a.runs || a.name.localeCompare(b.name)),
  };
}
