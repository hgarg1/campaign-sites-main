import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { prisma } from '@/lib/database';
import { billingConfig, toPlanInfo } from '@/lib/billing/entitlements';

export const dynamic = 'force-dynamic';

/**
 * BILL-6: GET /api/admin/billing/plans (billing:read): the plan catalogue, how many
 * orgs get each plan, and the switches. An org counts under the plan it gets: its
 * own, its payer's when billed through one, or the default plan when it has no
 * account yet.
 */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:billing:read');
  if (!auth.ok) return auth.error;
  const [plans, own, through, noAccount, config] = await Promise.all([
    prisma.billingPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
    prisma.billingAccount.groupBy({
      by: ['planKey'],
      where: { billedByOrgId: null, organization: { deletedAt: null } },
      _count: { _all: true },
    }),
    // Orgs with a payer link, by the plan they get: the payer's (or the default, if the payer
    // has no account) while the link holds (validPayer: still above, live, not itself billed
    // through), else their own. One query, whatever the size of the hierarchy.
    prisma.$queryRaw<Array<{ ownPlan: string; payerPlan: string | null; holds: boolean; n: bigint }>>`
      SELECT ba."planKey" AS "ownPlan", pa."planKey" AS "payerPlan",
             (po.id IS NOT NULL AND po."deletedAt" IS NULL AND pa."billedByOrgId" IS NULL
              AND EXISTS (SELECT 1 FROM "organization_ancestry" x
                          WHERE x."ancestorId" = ba."billedByOrgId" AND x."descendantId" = ba."organizationId" AND x."depth" > 0)) AS "holds",
             COUNT(*) AS "n"
      FROM "billing_accounts" ba
      JOIN "organizations" o ON o.id = ba."organizationId" AND o."deletedAt" IS NULL
      LEFT JOIN "organizations" po ON po.id = ba."billedByOrgId"
      LEFT JOIN "billing_accounts" pa ON pa."organizationId" = ba."billedByOrgId"
      WHERE ba."billedByOrgId" IS NOT NULL
      GROUP BY 1, 2, 3`,
    prisma.organization.count({ where: { deletedAt: null, billingAccount: null } }),
    billingConfig(),
  ]);
  const orgs = new Map(own.map((c) => [c.planKey, c._count._all]));
  const add = (key: string, n = 1) => orgs.set(key, (orgs.get(key) ?? 0) + n);
  for (const t of through) add(t.holds ? (t.payerPlan ?? config.defaultPlan) : t.ownPlan, Number(t.n));
  if (noAccount) add(config.defaultPlan, noAccount);
  return NextResponse.json(
    { plans: plans.map((p) => ({ ...toPlanInfo(p), orgCount: orgs.get(p.key) ?? 0, updatedAt: p.updatedAt })), config },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
