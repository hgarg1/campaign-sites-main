-- SEO-15: a campaign verifies its own domain with Google and Bing from the tenant portal.
ALTER TABLE "websites" ADD COLUMN "googleVerification" TEXT,
ADD COLUMN "bingVerification" TEXT;
