-- SEO-27: a campaign may list its site in the examples gallery, and carry a
-- "Site by CampaignSites" link in its footer. Both are off until it chooses.
ALTER TABLE "websites" ADD COLUMN "showcaseConsentAt" TIMESTAMP(3),
ADD COLUMN "showcaseConsentBy" TEXT,
ADD COLUMN "footerCredit" BOOLEAN NOT NULL DEFAULT false;
