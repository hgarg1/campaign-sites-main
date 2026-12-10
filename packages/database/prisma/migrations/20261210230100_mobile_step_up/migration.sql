-- MOB-28: step-up for the mobile admin workspace (docs/MOBILE_APP_PLAN.md §15).
-- The challenge a device may answer next, the one action on one target the
-- answer opens, and when. All single use; nullable, no backfill.
ALTER TABLE "mobile_devices" ADD COLUMN IF NOT EXISTS "stepUpChallenge" TEXT;
ALTER TABLE "mobile_devices" ADD COLUMN IF NOT EXISTS "stepUpGrant" TEXT;
ALTER TABLE "mobile_devices" ADD COLUMN IF NOT EXISTS "stepUpAt" TIMESTAMP(3);
