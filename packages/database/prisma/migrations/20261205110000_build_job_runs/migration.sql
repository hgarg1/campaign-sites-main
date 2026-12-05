-- AlterTable
ALTER TABLE "build_jobs" ADD COLUMN     "attempt" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "costUsd" DECIMAL(10,4),
ADD COLUMN     "releaseId" TEXT,
ADD COLUMN     "runId" TEXT;

-- CreateIndex
CREATE INDEX "build_jobs_websiteId_createdAt_idx" ON "build_jobs"("websiteId", "createdAt");

-- CreateIndex
CREATE INDEX "build_jobs_status_createdAt_idx" ON "build_jobs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "build_jobs_runId_idx" ON "build_jobs"("runId");

