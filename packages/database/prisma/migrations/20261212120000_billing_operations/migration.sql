-- BILL Phase 6 (docs/BILLING_PLAN.md): operations.
-- BILL-17: what the current subscription costs a month, for MRR (written by the webhook sync).
ALTER TABLE "billing_accounts" ADD COLUMN IF NOT EXISTS "stripeMonthlyCents" INTEGER;
-- BILL-18: an Enterprise price an admin set for this organization, paid through Checkout.
ALTER TABLE "billing_accounts" ADD COLUMN IF NOT EXISTS "enterprisePriceId" TEXT;
ALTER TABLE "billing_accounts" ADD COLUMN IF NOT EXISTS "enterpriseAmountCents" INTEGER;
ALTER TABLE "billing_accounts" ADD COLUMN IF NOT EXISTS "enterpriseInterval" TEXT;
-- BILL-17: refunds and disputes, with their amount.
ALTER TABLE "billing_events" ADD COLUMN IF NOT EXISTS "amountCents" INTEGER;
CREATE INDEX IF NOT EXISTS "billing_events_type_processedAt_idx" ON "billing_events" ("type", "processedAt");
