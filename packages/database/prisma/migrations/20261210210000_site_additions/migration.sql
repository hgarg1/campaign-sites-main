-- ADD-4 (docs/SITE_ADDITIONS_PLAN.md): addition requests, scoped components and their
-- entitlements, where a release came from and which components it uses, and approvals
-- a site addition asks for (no build run, so no run id or hook token).
-- Additive only: old code keeps working while this deploys. Every ALTER is metadata-only;
-- the lock timeout makes a busy table fail the deploy rather than queue the site's readers.
SET lock_timeout = '5s';

CREATE TYPE "ReleaseOrigin" AS ENUM ('RUN', 'EDITOR', 'ADDITION');

-- CreateEnum
CREATE TYPE "ApprovalSource" AS ENUM ('RUN', 'ADDITION');

-- CreateEnum
CREATE TYPE "AdditionStatus" AS ENUM ('DRAFT', 'FITTING', 'FIT_FAILED', 'NEEDS_COMPONENT', 'COMPONENT_BUILDING', 'PREVIEW_READY', 'AWAITING_SIGNOFF', 'AWAITING_APPROVAL', 'APPROVED', 'LIVE', 'DECLINED', 'REJECTED', 'EXPIRED', 'WITHDRAWN', 'STALE');

-- CreateEnum
CREATE TYPE "ComponentScope" AS ENUM ('SCOPED', 'GLOBAL');

-- AlterEnum

ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ADDITION_PREVIEW_READY';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ADDITION_APPROVAL_REQUESTED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ADDITION_UPDATED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ADDITION_LIVE';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ADDITION_NEEDS_COMPONENT';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ADDITION_SIGNOFF_REQUESTED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ADDITION_ESCALATED';

-- AlterTable
ALTER TABLE "site_releases" ADD COLUMN     "components" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "origin" "ReleaseOrigin" NOT NULL DEFAULT 'EDITOR';

-- AlterTable
ALTER TABLE "release_approvals" ADD COLUMN     "additionRequestId" TEXT,
ADD COLUMN     "source" "ApprovalSource" NOT NULL DEFAULT 'RUN',
ALTER COLUMN "runId" DROP NOT NULL,
ALTER COLUMN "token" DROP NOT NULL;

-- CreateTable
CREATE TABLE "addition_requests" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "pageSlug" TEXT NOT NULL DEFAULT '',
    "placement" JSONB NOT NULL,
    "prompt" TEXT NOT NULL,
    "providedText" JSONB NOT NULL DEFAULT '[]',
    "assetIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "AdditionStatus" NOT NULL DEFAULT 'DRAFT',
    "fit" JSONB,
    "fitAttempts" INTEGER NOT NULL DEFAULT 0,
    "buildJobId" TEXT,
    "baseReleaseId" TEXT,
    "previewReleaseId" TEXT,
    "componentKey" TEXT,
    "signedOffById" TEXT,
    "signedOffAt" TIMESTAMP(3),
    "staffNote" TEXT,
    "staffById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "liveAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "addition_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog_components" (
    "key" TEXT NOT NULL,
    "scope" "ComponentScope" NOT NULL DEFAULT 'SCOPED',
    "requestId" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "promotedById" TEXT,
    "promotedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalog_components_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "component_entitlements" (
    "id" TEXT NOT NULL,
    "componentKey" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "includeDescendants" BOOLEAN NOT NULL DEFAULT true,
    "grantedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "component_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "addition_requests_websiteId_status_idx" ON "addition_requests"("websiteId", "status");

-- CreateIndex
CREATE INDEX "addition_requests_organizationId_createdAt_idx" ON "addition_requests"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "addition_requests_previewReleaseId_idx" ON "addition_requests"("previewReleaseId");

-- CreateIndex
CREATE INDEX "addition_requests_status_updatedAt_idx" ON "addition_requests"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "component_entitlements_organizationId_idx" ON "component_entitlements"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "component_entitlements_componentKey_organizationId_key" ON "component_entitlements"("componentKey", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "release_approvals_additionRequestId_key" ON "release_approvals"("additionRequestId");

-- AddForeignKey
ALTER TABLE "release_approvals" ADD CONSTRAINT "release_approvals_additionRequestId_fkey" FOREIGN KEY ("additionRequestId") REFERENCES "addition_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "addition_requests" ADD CONSTRAINT "addition_requests_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "addition_requests" ADD CONSTRAINT "addition_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "component_entitlements" ADD CONSTRAINT "component_entitlements_componentKey_fkey" FOREIGN KEY ("componentKey") REFERENCES "catalog_components"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "component_entitlements" ADD CONSTRAINT "component_entitlements_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A build run's approval has a run and a hook token; a site addition's has its request
-- instead. Old code only writes the first kind, so existing rows pass.
ALTER TABLE "release_approvals" ADD CONSTRAINT "release_approvals_source_check" CHECK (
  ("source" = 'RUN' AND "runId" IS NOT NULL AND "token" IS NOT NULL AND "additionRequestId" IS NULL)
  OR ("source" = 'ADDITION' AND "additionRequestId" IS NOT NULL AND "runId" IS NULL AND "token" IS NULL)
) NOT VALID;
ALTER TABLE "release_approvals" VALIDATE CONSTRAINT "release_approvals_source_check";
