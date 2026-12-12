-- BILL-15: notices to an organization's owners about its plan (a failed payment, a grace or comp ending).
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'BILLING_NOTICE';

-- BILL-16 / B11: when the organization lost Salesforce and HubSpot sync; it keeps syncing 30 days from then.
ALTER TABLE "billing_accounts" ADD COLUMN "crmSyncLostAt" TIMESTAMP(3);

-- BILL-20 / B12: building a new component for a site addition. Legacy and Enterprise include it.
UPDATE "billing_plans"
SET "features" = COALESCE("features", '{}'::jsonb) || jsonb_build_object('customComponents', "key" IN ('legacy', 'enterprise')),
    "updatedAt" = NOW()
WHERE NOT (COALESCE("features", '{}'::jsonb) ? 'customComponents');
