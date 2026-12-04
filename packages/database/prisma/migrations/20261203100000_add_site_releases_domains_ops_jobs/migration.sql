-- PW-102: releases, domains and ops jobs (docs/PROVISIONING_WORKER_DESIGN.md §6).
--
-- Website.status keeps its meaning (pipeline status). Whether a site is live is
-- derived: "liveReleaseId" IS NOT NULL AND "mode" = 'NORMAL'. Existing PUBLISHED
-- sites have no release yet; the PW-107 backfill creates one from their pages.
--
-- websites → site_releases uses a composite key ("liveReleaseId", "id") →
-- ("id", "websiteId"), so a site can only point at one of its own releases, and
-- a live release cannot be deleted (RESTRICT) until the pointer moves.

-- CreateEnum
CREATE TYPE "SiteMode" AS ENUM ('NORMAL', 'MAINTENANCE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ReleaseStatus" AS ENUM ('READY', 'LIVE', 'SUPERSEDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DomainStatus" AS ENUM ('PENDING', 'AWAITING_DNS', 'VERIFYING', 'ACTIVE', 'MISCONFIGURED', 'CONFLICT', 'REMOVING');

-- CreateEnum
CREATE TYPE "DomainConnectMethod" AS ENUM ('DOMAIN_CONNECT', 'MANUAL', 'PURCHASED');

-- AlterTable
ALTER TABLE "websites" ADD COLUMN     "activeRunId" TEXT,
ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "electionDate" TIMESTAMP(3),
ADD COLUMN     "liveReleaseId" TEXT,
ADD COLUMN     "mode" "SiteMode" NOT NULL DEFAULT 'NORMAL';

-- CreateTable
CREATE TABLE "site_releases" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "spec" JSONB NOT NULL,
    "theme" JSONB NOT NULL,
    "integrations" JSONB NOT NULL,
    "specHash" TEXT NOT NULL,
    "status" "ReleaseStatus" NOT NULL DEFAULT 'READY',
    "verification" JSONB,
    "verifiedAt" TIMESTAMP(3),
    "runId" TEXT,
    "createdBy" TEXT NOT NULL,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_releases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_domains" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "status" "DomainStatus" NOT NULL DEFAULT 'PENDING',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "connectMethod" "DomainConnectMethod",
    "connectStateHash" TEXT,
    "verification" JSONB,
    "lastCheckedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "site_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_jobs" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "runId" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "error" TEXT,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ops_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "site_releases_websiteId_createdAt_idx" ON "site_releases"("websiteId", "createdAt");

-- CreateIndex
CREATE INDEX "site_releases_websiteId_specHash_idx" ON "site_releases"("websiteId", "specHash");

-- CreateIndex
CREATE UNIQUE INDEX "site_releases_id_websiteId_key" ON "site_releases"("id", "websiteId");

-- CreateIndex
CREATE UNIQUE INDEX "site_domains_hostname_key" ON "site_domains"("hostname");

-- CreateIndex
CREATE INDEX "site_domains_websiteId_idx" ON "site_domains"("websiteId");

-- CreateIndex
CREATE INDEX "site_domains_status_lastCheckedAt_idx" ON "site_domains"("status", "lastCheckedAt");

-- CreateIndex
CREATE INDEX "ops_jobs_kind_status_idx" ON "ops_jobs"("kind", "status");

-- CreateIndex
CREATE INDEX "ops_jobs_subjectType_subjectId_idx" ON "ops_jobs"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "ops_jobs_status_createdAt_idx" ON "ops_jobs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "websites_mode_idx" ON "websites"("mode");

-- CreateIndex
CREATE UNIQUE INDEX "websites_liveReleaseId_id_key" ON "websites"("liveReleaseId", "id");

-- AddForeignKey
ALTER TABLE "websites" ADD CONSTRAINT "websites_liveReleaseId_id_fkey" FOREIGN KEY ("liveReleaseId", "id") REFERENCES "site_releases"("id", "websiteId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "site_releases" ADD CONSTRAINT "site_releases_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site_domains" ADD CONSTRAINT "site_domains_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At most one primary custom domain per site. Prisma cannot express a partial
-- index, so it lives only here (same approach as governance_proxies).
CREATE UNIQUE INDEX "site_domains_one_primary_per_site_key"
  ON "site_domains"("websiteId")
  WHERE "isPrimary";
