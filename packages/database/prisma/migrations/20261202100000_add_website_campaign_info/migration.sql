-- What the create-website wizard collects (template key, campaign type,
-- district, description). The wizard used to send these and the API dropped them.
ALTER TABLE "websites" ADD COLUMN "campaignInfo" JSONB;
