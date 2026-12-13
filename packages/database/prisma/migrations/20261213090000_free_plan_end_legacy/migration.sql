-- BILL Phase 7 (docs/BILLING_PLAN.md, B14): a Free plan for drafts, Legacy ended, payment enforced.
--
-- - Free: one draft site and its media, no builds, no AI, no paid features, never published.
--   It is not bought online; an organization leaves it by buying a plan.
-- - Every organization on Legacy, and every one with no account yet, gets the cheapest plan
--   sold online (Starter) arranged by our team at no charge, with no end date (internal test
--   organizations: there are no paying customers yet; decided by the owner 2026-12-12). No
--   counsel sign-off is recorded (none was given); each move is in the admin audit log as
--   BILLING_LEGACY_ENDED, by system:migration.
-- - New organizations start on Free (always: the app ignores any other default), and payment
--   is enforced.
-- - The Legacy plan, its comp reason and the launch's Legacy end date are removed.
--
-- Every statement stands alone (no temporary table), and running it again changes nothing.
SET lock_timeout = '5s';

-- The Free plan (B14).
INSERT INTO "billing_plans" ("key", "name", "priceUsdMonthly", "limits", "features", "selfServe", "active", "sortOrder", "updatedAt")
VALUES ('free', 'Free', 0,
  '{"sites": 1, "customDomains": 0, "buildsPerMonth": 0, "llmBudgetUsdPerMonth": 0, "storageBytes": 524288000}'::jsonb,
  '{"crmSync": false, "photoCutouts": false, "whiteLabel": false, "childOrgs": false, "customComponents": false}'::jsonb,
  false, true, 0, NOW())
ON CONFLICT ("key") DO NOTHING;

-- Organizations on Legacy: the cheapest plan sold online, arranged at no charge, no end date.
WITH "floor" AS (
  SELECT COALESCE(
    (SELECT "key" FROM "billing_plans"
     WHERE "active" AND "selfServe" AND "priceUsdMonthly" > 0 AND "key" NOT IN ('legacy', 'free')
     ORDER BY "priceUsdMonthly", "sortOrder" LIMIT 1),
    'starter') AS "key"
), "moved" AS (
  UPDATE "billing_accounts"
  SET "planKey" = (SELECT "key" FROM "floor"),
      "status" = 'COMPED',
      "compReason" = 'INTERNAL_TEST',
      "compedUntil" = NULL,
      "graceEndsAt" = NULL,
      "compApprovedBy" = NULL,
      "compApprovedAt" = NULL,
      "updatedAt" = NOW()
  WHERE "planKey" = 'legacy'
  RETURNING "organizationId", "planKey"
)
INSERT INTO "system_admin_audit_logs" ("id", "action", "resourceType", "resourceId", "changes", "performedBy", "justification", "status")
SELECT gen_random_uuid()::text, 'BILLING_LEGACY_ENDED', 'BillingAccount', m."organizationId",
  jsonb_build_object('from', 'legacy', 'planKey', m."planKey", 'status', 'COMPED', 'compReason', 'INTERNAL_TEST', 'migration', '20261213090000_free_plan_end_legacy'),
  'system:migration', 'Legacy ended (BILL Phase 7, B14): moved to the cheapest plan sold online, arranged at no charge', 'success'
FROM "moved" m;

-- A change to Legacy waiting for the end of a period never happens.
UPDATE "billing_accounts" SET "pendingPlanKey" = NULL, "updatedAt" = NOW() WHERE "pendingPlanKey" = 'legacy';

-- Any other comp given as Legacy is an internal one from now on (compared as text, so this
-- still runs once LEGACY is gone from the type).
UPDATE "billing_accounts" SET "compReason" = 'INTERNAL_TEST', "updatedAt" = NOW() WHERE "compReason"::text = 'LEGACY';

-- Live organizations with no account read the default plan (Legacy until now): the same plan.
-- Only while Legacy still exists: once it is gone, an organization without an account is a new
-- one, on Free.
WITH "floor" AS (
  SELECT COALESCE(
    (SELECT "key" FROM "billing_plans"
     WHERE "active" AND "selfServe" AND "priceUsdMonthly" > 0 AND "key" NOT IN ('legacy', 'free')
     ORDER BY "priceUsdMonthly", "sortOrder" LIMIT 1),
    'starter') AS "key"
), "added" AS (
  INSERT INTO "billing_accounts" ("id", "organizationId", "planKey", "status", "compReason", "updatedAt")
  SELECT gen_random_uuid()::text, o."id", (SELECT "key" FROM "floor"), 'COMPED', 'INTERNAL_TEST', NOW()
  FROM "organizations" o
  WHERE o."deletedAt" IS NULL
    AND EXISTS (SELECT 1 FROM "billing_plans" p WHERE p."key" = 'legacy')
    AND NOT EXISTS (SELECT 1 FROM "billing_accounts" a WHERE a."organizationId" = o."id")
  ON CONFLICT ("organizationId") DO NOTHING
  RETURNING "organizationId", "planKey"
)
INSERT INTO "system_admin_audit_logs" ("id", "action", "resourceType", "resourceId", "changes", "performedBy", "justification", "status")
SELECT gen_random_uuid()::text, 'BILLING_LEGACY_ENDED', 'BillingAccount', a."organizationId",
  jsonb_build_object('from', 'no account (Legacy by default)', 'planKey', a."planKey", 'status', 'COMPED', 'compReason', 'INTERNAL_TEST', 'migration', '20261213090000_free_plan_end_legacy'),
  'system:migration', 'Legacy ended (BILL Phase 7, B14): moved to the cheapest plan sold online, arranged at no charge', 'success'
FROM "added" a;

-- The switches: new organizations start on Free, and payment is enforced.
INSERT INTO "system_config" (key, value, "updatedAt")
VALUES ('billing.defaultPlan', '"free"'::jsonb, NOW()), ('billing.enforce', 'true'::jsonb, NOW())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "updatedAt" = NOW();
DELETE FROM "system_config" WHERE key = 'billing.launchLegacyUntil';

-- Legacy is gone.
DELETE FROM "billing_plans" WHERE "key" = 'legacy';

-- CompReason without LEGACY.
ALTER TYPE "CompReason" RENAME TO "CompReason_old";
CREATE TYPE "CompReason" AS ENUM ('SALES_CONTRACT', 'SERVICE_CREDIT', 'INTERNAL_TEST');
ALTER TABLE "billing_accounts" ALTER COLUMN "compReason" TYPE "CompReason" USING ("compReason"::text::"CompReason");
DROP TYPE "CompReason_old";
