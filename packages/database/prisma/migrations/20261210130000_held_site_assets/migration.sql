-- ADD-7 (docs/SITE_ADDITIONS_PLAN.md): a photo uploaded by someone who may ask for
-- site additions but not edit the site is held: public site hosts do not show it
-- until a release they serve uses it. Additive, metadata-only (constant default).
SET lock_timeout = '5s';

ALTER TABLE "site_assets" ADD COLUMN "held" BOOLEAN NOT NULL DEFAULT false;
