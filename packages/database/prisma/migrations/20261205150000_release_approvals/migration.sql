-- PW-209: approval requests for releases.

-- AlterEnum
ALTER TYPE "NotificationEventType" ADD VALUE 'WEBSITE_APPROVAL_REQUESTED';

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "release_approvals" (
    "id" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requestedBy" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remindedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "release_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "release_approvals_releaseId_key" ON "release_approvals"("releaseId");

-- CreateIndex
CREATE UNIQUE INDEX "release_approvals_token_key" ON "release_approvals"("token");

-- CreateIndex
CREATE INDEX "release_approvals_websiteId_status_idx" ON "release_approvals"("websiteId", "status");

-- AddForeignKey
ALTER TABLE "release_approvals" ADD CONSTRAINT "release_approvals_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "site_releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
