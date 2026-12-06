-- PW-220: the engagement pack's shared entries table. Additive only.

-- CreateEnum
CREATE TYPE "CapabilityEntryStatus" AS ENUM ('RECEIVED', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "capability_entries" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "releaseId" TEXT,
    "feature" TEXT NOT NULL,
    "ref" TEXT NOT NULL DEFAULT '',
    "facet" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "startsAt" TIMESTAMP(3),
    "status" "CapabilityEntryStatus" NOT NULL DEFAULT 'RECEIVED',
    "data" JSONB NOT NULL,
    "reply" TEXT,
    "consentText" TEXT,
    "dedupeKey" TEXT,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "authorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,

    CONSTRAINT "capability_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "capability_entries_websiteId_feature_ref_dedupeKey_key" ON "capability_entries"("websiteId", "feature", "ref", "dedupeKey");

-- CreateIndex
CREATE INDEX "capability_entries_websiteId_feature_status_createdAt_idx" ON "capability_entries"("websiteId", "feature", "status", "createdAt");

-- CreateIndex
CREATE INDEX "capability_entries_websiteId_feature_status_startsAt_idx" ON "capability_entries"("websiteId", "feature", "status", "startsAt");

-- CreateIndex
CREATE INDEX "capability_entries_websiteId_ipHash_createdAt_idx" ON "capability_entries"("websiteId", "ipHash", "createdAt");

-- AddForeignKey
ALTER TABLE "capability_entries" ADD CONSTRAINT "capability_entries_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
