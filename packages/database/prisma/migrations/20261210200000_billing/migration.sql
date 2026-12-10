-- BILL-3 (docs/BILLING_PLAN.md): plans as data, one billing account per org, admin
-- overrides, and the Stripe events applied. Every org that exists now gets a
-- `legacy` account, comped, so nothing changes for existing customers; legacy's
-- builds and model budget are today's `provisioning.limits` (or its defaults).
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "BillingStatus" AS ENUM ('COMPED', 'NONE', 'INCOMPLETE', 'TRIALING', 'ACTIVE', 'PAST_DUE', 'UNPAID', 'CANCELED');

-- CreateEnum
CREATE TYPE "CompReason" AS ENUM ('SALES_CONTRACT', 'SERVICE_CREDIT', 'INTERNAL_TEST', 'LEGACY');

-- CreateTable
CREATE TABLE "billing_plans" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priceUsdMonthly" INTEGER,
    "limits" JSONB NOT NULL,
    "features" JSONB NOT NULL,
    "selfServe" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_plans_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "billing_accounts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "status" "BillingStatus" NOT NULL DEFAULT 'NONE',
    "compReason" "CompReason",
    "compedUntil" TIMESTAMP(3),
    "compApprovedBy" TEXT,
    "compApprovedAt" TIMESTAMP(3),
    "fecCommitteeId" TEXT,
    "stripeCustomerId" TEXT,
    "stripeSubscriptionId" TEXT,
    "checkoutSessionId" TEXT,
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "pendingPlanKey" TEXT,
    "graceEndsAt" TIMESTAMP(3),
    "billedByOrgId" TEXT,
    "stripeSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_overrides" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "limits" JSONB,
    "features" JSONB,
    "reason" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "grantedById" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_events" (
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "organizationId" TEXT,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_events_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_accounts_organizationId_key" ON "billing_accounts"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "billing_accounts_stripeCustomerId_key" ON "billing_accounts"("stripeCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "billing_accounts_stripeSubscriptionId_key" ON "billing_accounts"("stripeSubscriptionId");

-- CreateIndex
CREATE INDEX "billing_accounts_billedByOrgId_idx" ON "billing_accounts"("billedByOrgId");

-- CreateIndex
CREATE INDEX "billing_accounts_status_idx" ON "billing_accounts"("status");

-- CreateIndex
CREATE INDEX "billing_overrides_organizationId_idx" ON "billing_overrides"("organizationId");

-- CreateIndex
CREATE INDEX "billing_events_organizationId_idx" ON "billing_events"("organizationId");

-- AddForeignKey
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_planKey_fkey" FOREIGN KEY ("planKey") REFERENCES "billing_plans"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_billedByOrgId_fkey" FOREIGN KEY ("billedByOrgId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_overrides" ADD CONSTRAINT "billing_overrides_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- An org is never billed through itself.
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_not_self_billed" CHECK ("billedByOrgId" IS NULL OR "billedByOrgId" <> "organizationId");

-- BILL-5: a deleted site's builds and model spend for its month, so the plan's
-- monthly caps do not reset when a site (and, by cascade, its build jobs) is deleted.
-- B6: kind 'member' is the month of an org that left a payer's pool, counted in the pool only.
CREATE TABLE "billing_usage_carry" (
    "organizationId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'site',
    "runs" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_usage_carry_pkey" PRIMARY KEY ("organizationId","month","kind"),
    CONSTRAINT "billing_usage_carry_kind" CHECK ("kind" IN ('site', 'member'))
);

ALTER TABLE "billing_usage_carry" ADD CONSTRAINT "billing_usage_carry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The plans (B1). limits: a number, or null for unlimited. storageBytes in bytes.
INSERT INTO "billing_plans" ("key", "name", "priceUsdMonthly", "limits", "features", "selfServe", "active", "sortOrder", "updatedAt")
SELECT 'legacy', 'Legacy', NULL,
  jsonb_build_object(
    'sites', NULL, 'customDomains', NULL, 'storageBytes', NULL,
    'buildsPerMonth', COALESCE((SELECT CASE WHEN jsonb_typeof(value->'buildsPerMonth') = 'number' AND (value->>'buildsPerMonth')::numeric >= 0 THEN LEAST(floor((value->>'buildsPerMonth')::numeric), 2147483647)::int END FROM "system_config" WHERE key = 'provisioning.limits'), 50),
    'llmBudgetUsdPerMonth', COALESCE((SELECT CASE WHEN jsonb_typeof(value->'llmBudgetUsdPerMonth') = 'number' AND (value->>'llmBudgetUsdPerMonth')::numeric >= 0 THEN (value->>'llmBudgetUsdPerMonth')::numeric END FROM "system_config" WHERE key = 'provisioning.limits'), 500)
  ),
  '{"crmSync": true, "photoCutouts": true, "whiteLabel": true, "childOrgs": true}'::jsonb,
  false, true, 0, NOW()
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "billing_plans" ("key", "name", "priceUsdMonthly", "limits", "features", "selfServe", "active", "sortOrder", "updatedAt") VALUES
  ('starter', 'Starter', 99,
    '{"sites": 1, "customDomains": 0, "buildsPerMonth": 20, "llmBudgetUsdPerMonth": 100, "storageBytes": 2147483648}'::jsonb,
    '{"crmSync": false, "photoCutouts": false, "whiteLabel": false, "childOrgs": false}'::jsonb,
    true, true, 1, NOW()),
  ('growth', 'Growth', 299,
    '{"sites": 5, "customDomains": 5, "buildsPerMonth": 50, "llmBudgetUsdPerMonth": 500, "storageBytes": 10737418240}'::jsonb,
    '{"crmSync": true, "photoCutouts": true, "whiteLabel": false, "childOrgs": false}'::jsonb,
    true, true, 2, NOW()),
  ('enterprise', 'Enterprise', NULL,
    '{"sites": null, "customDomains": null, "buildsPerMonth": 200, "llmBudgetUsdPerMonth": 2000, "storageBytes": 107374182400}'::jsonb,
    '{"crmSync": true, "photoCutouts": true, "whiteLabel": true, "childOrgs": true}'::jsonb,
    false, true, 3, NOW())
ON CONFLICT ("key") DO NOTHING;

-- Every org that exists today keeps what it has: legacy, comped, no end date yet (B9).
INSERT INTO "billing_accounts" ("id", "organizationId", "planKey", "status", "compReason", "updatedAt")
SELECT gen_random_uuid()::text, o."id", 'legacy', 'COMPED', 'LEGACY', NOW()
FROM "organizations" o
ON CONFLICT ("organizationId") DO NOTHING;

-- The two switches (docs/BILLING_PLAN.md, "Decisions"). Off and legacy: payment is
-- not enforced, and an org with no account (one made after this migration) gets
-- the legacy plan, until an operator changes them. A re-run keeps their values.
INSERT INTO "system_config" (key, value, "updatedAt")
VALUES
  ('billing.enforce', 'false'::jsonb, NOW()),
  ('billing.defaultPlan', '"legacy"'::jsonb, NOW())
ON CONFLICT (key) DO NOTHING;
