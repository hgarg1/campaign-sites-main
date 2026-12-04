-- PW-107: the site-level draft (site, theme, chrome, integrations); page content
-- stays in "pages". Releases are assembled from both. One release per distinct
-- spec per site, enforced by the database so concurrent requests cannot both
-- insert.

-- DropIndex
DROP INDEX "site_releases_websiteId_specHash_idx";

-- AlterTable
ALTER TABLE "websites" ADD COLUMN     "siteDraft" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "site_releases_websiteId_specHash_key" ON "site_releases"("websiteId", "specHash");

