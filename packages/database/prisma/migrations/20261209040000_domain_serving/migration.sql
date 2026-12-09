-- SEO-45: a MISCONFIGURED domain keeps serving for 14 days from this time.
ALTER TABLE "site_domains" ADD COLUMN "misconfiguredAt" TIMESTAMP(3);
UPDATE "site_domains" SET "misconfiguredAt" = "updatedAt" WHERE "status" = 'MISCONFIGURED';
