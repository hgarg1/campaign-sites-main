-- PW-405: CRM sync state on contribution events: backoff, a claim lock, and the CRM records written.

-- AlterEnum
ALTER TYPE "NotificationEventType" ADD VALUE 'CONTRIBUTION_SYNC_FAILED';

-- AlterTable
ALTER TABLE "contribution_events" ADD COLUMN     "crmContactId" TEXT,
ADD COLUMN     "crmProvider" TEXT,
ADD COLUMN     "crmRecordId" TEXT,
ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "contribution_events_syncStatus_nextAttemptAt_idx" ON "contribution_events"("syncStatus", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "contribution_events_organizationId_receivedAt_idx" ON "contribution_events"("organizationId", "receivedAt");

