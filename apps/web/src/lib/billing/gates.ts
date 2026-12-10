/**
 * BILL-7: the plan gates of the enforcement table (docs/BILLING_PLAN.md). Every
 * gated route refuses with one shape, 402 `{ error, reason, upgrade? }`, which
 * the tenant UI turns into an UpgradePrompt.
 *
 * Plan limits and features apply whether or not payment is enforced; only a
 * lapsed standing is logged and allowed while `billing.enforce` is off. Every
 * org that existed before billing is on Legacy, which allows all of them.
 * Publishing, rollback, reads and live serving are never gated.
 */
import type { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import {
  billingRefusalBody,
  entitlements,
  requireFeature,
  requireLimit,
  requirePaidStanding,
  type BillingRefusal,
  type Entitlements,
  type FeatureKey,
  type LimitKey,
} from './entitlements';

/** Advisory lock class for counted limits (sites, domains, storage); the key is the org. */
export const BILLING_LIMITS_LOCK = 7_310_002;

/** CRM providers behind `crmSync`; fundraising integrations (ActBlue, Anedot) are never gated. */
export const CRM_PROVIDERS: ReadonlySet<string> = new Set(['salesforce', 'hubspot']);

export const isCrmProvider = (provider: unknown): boolean =>
  typeof provider === 'string' && CRM_PROVIDERS.has(provider.trim().toLowerCase());

export function refusalResponse(r: BillingRefusal): NextResponse {
  return NextResponse.json(billingRefusalBody(r), { status: r.status });
}

/**
 * A feature gate. `spends` names work that costs the platform money (a cut-out),
 * which also needs paid standing.
 */
export async function featureGate(organizationId: string, feature: FeatureKey, opts: { spends?: string } = {}): Promise<BillingRefusal | null> {
  const ent = await entitlements(organizationId);
  if (opts.spends) {
    const lapsed = requirePaidStanding(ent, opts.spends);
    if (lapsed) return lapsed;
  }
  return requireFeature(ent, feature);
}

type Tx = Prisma.TransactionClient;

export interface CountedLimit {
  limit: LimitKey;
  /** What the org holds now, read inside the locked transaction. */
  used: (tx: Tx) => Promise<number>;
  /** How much the change adds (0 adds nothing and is never refused). */
  adding: number;
}

/**
 * Runs `create` in a transaction that first takes the org's limits lock, counts
 * and checks the limit, so two requests cannot both take the last site, domain
 * or byte. An unlimited plan skips the count. A refusal rolls nothing back,
 * because nothing was written.
 */
export async function withinLimit<T>(
  organizationId: string,
  counted: CountedLimit,
  create: (tx: Tx) => Promise<T>,
  opts: { ent?: Entitlements } = {},
): Promise<{ ok: true; value: T } | BillingRefusal> {
  const ent = opts.ent ?? (await entitlements(organizationId));
  if (ent.limits[counted.limit] === null || counted.adding <= 0) {
    return { ok: true, value: await prisma.$transaction((tx) => create(tx)) };
  }
  let refusal: BillingRefusal | null = null;
  const value = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BILLING_LIMITS_LOCK}::int, hashtext(${organizationId}))`;
    refusal = await requireLimit(ent, counted.limit, await counted.used(tx), counted.adding);
    if (refusal) return null;
    return create(tx);
  });
  if (refusal) return refusal;
  return { ok: true, value: value as T };
}

// ─── What each counted limit counts ──────────────────────────────────────────

// The Usage page's meters read these same counters (lib/billing/plan-usage), so a meter
// and a refusal never disagree.

/** Sites: every site of the org, drafts included; an archived or deleted site no longer counts. */
export const countSites = (organizationId: string) => (tx: Tx) => tx.website.count({ where: { organizationId, archivedAt: null } });

/**
 * Custom domains, org total: each main address once (a www twin that redirects to
 * it is the same domain). A domain removed by its site (RETIRED, REMOVING) no
 * longer counts.
 */
export const countCustomDomains = (organizationId: string) => async (tx: Tx) => {
  const rows = await tx.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n
    FROM "site_domains" d JOIN "websites" w ON w."id" = d."websiteId"
    WHERE w."organizationId" = ${organizationId}
      AND d."status" NOT IN ('RETIRED', 'REMOVING')
      AND COALESCE(d."verification"->>'redirectTo', '') = ''`;
  return Number(rows[0]?.n ?? 0);
};

/** Media storage: the bytes of every image on the org's sites, cut-outs included. */
export const countStorageBytes = (organizationId: string) => async (tx: Tx) => {
  const sum = await tx.siteAsset.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } });
  return Number(sum._sum.sizeBytes ?? 0);
};

/**
 * White label is the admin-set column and the plan, never the column alone
 * (BILL-3): the plan allows it, the column says this org has it switched on.
 */
export async function effectiveWhiteLabel(organizationId: string, column: boolean | null | undefined): Promise<boolean> {
  if (!column) return false;
  return (await entitlements(organizationId)).features.whiteLabel;
}
