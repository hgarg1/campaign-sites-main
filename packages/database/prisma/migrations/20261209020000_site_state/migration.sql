-- SEO-42: when a site's mode last changed (a suspension answers 503 for 14 days, then 404).
ALTER TABLE "websites" ADD COLUMN "modeChangedAt" TIMESTAMP(3);
-- Sites already suspended or archived: count from now.
UPDATE "websites" SET "modeChangedAt" = NOW() WHERE "mode" <> 'NORMAL' AND "modeChangedAt" IS NULL;

-- SEO-42/43: addresses that once served a live site (deleted sites, renamed slugs, moved domains).
CREATE TABLE "site_tombstones" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "redirectTo" TEXT,
    "holdUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_tombstones_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "site_tombstones_key_key" ON "site_tombstones"("key");
CREATE INDEX "site_tombstones_websiteId_idx" ON "site_tombstones"("websiteId");
