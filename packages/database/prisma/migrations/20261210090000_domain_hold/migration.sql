-- SEO-45: a removed domain that was serving is held for 180 days, redirecting
-- to the site's main address, before it is detached.

-- AlterEnum
ALTER TYPE "DomainStatus" ADD VALUE 'RETIRED';

-- AlterTable
ALTER TABLE "site_domains" ADD COLUMN "retiredAt" TIMESTAMP(3);
