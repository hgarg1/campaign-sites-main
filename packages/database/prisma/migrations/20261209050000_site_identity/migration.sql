-- SEO-47: a new site stays out of search until staff confirm its candidate.
ALTER TYPE "NotificationEventType" ADD VALUE 'SITE_IDENTITY_REVIEW';

ALTER TABLE "websites" ADD COLUMN "identityConfirmedAt" TIMESTAMP(3),
ADD COLUMN "identityConfirmedBy" TEXT;

-- Sites already live were onboarded before this check; they keep their place in search.
UPDATE "websites" SET "identityConfirmedAt" = CURRENT_TIMESTAMP, "identityConfirmedBy" = 'migration:SEO-47' WHERE "liveReleaseId" IS NOT NULL;

ALTER TABLE "site_monitors" ADD COLUMN "safetyCheckedAt" TIMESTAMP(3),
ADD COLUMN "safetyThreats" TEXT[] DEFAULT ARRAY[]::TEXT[];
