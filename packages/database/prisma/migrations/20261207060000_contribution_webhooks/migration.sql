-- PW-404: contribution webhooks. Hashes only for the webhook key and password;
-- events are unique per (organization, provider, eventKey) so a redelivery is stored once.

-- AlterTable
ALTER TABLE "integrations" ADD COLUMN     "webhookIssuedAt" TIMESTAMP(3),
ADD COLUMN     "webhookKeyHash" TEXT,
ADD COLUMN     "webhookLastEventAt" TIMESTAMP(3),
ADD COLUMN     "webhookPasswordHash" TEXT;

-- AlterTable
ALTER TABLE "organization_integrations" ADD COLUMN     "webhookIssuedAt" TIMESTAMP(3),
ADD COLUMN     "webhookKeyHash" TEXT,
ADD COLUMN     "webhookLastEventAt" TIMESTAMP(3),
ADD COLUMN     "webhookPasswordHash" TEXT;

-- CreateTable
CREATE TABLE "contribution_events" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "websiteId" TEXT,
    "integrationId" TEXT,
    "orgIntegrationId" TEXT,
    "provider" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "providerEvent" TEXT,
    "externalId" TEXT NOT NULL,
    "amountCents" INTEGER,
    "donorEmail" TEXT,
    "donorFirstName" TEXT,
    "donorLastName" TEXT,
    "refcode" TEXT,
    "formName" TEXT,
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "occurredAt" TIMESTAMP(3),
    "payload" JSONB,
    "syncStatus" TEXT NOT NULL DEFAULT 'pending',
    "syncAttempts" INTEGER NOT NULL DEFAULT 0,
    "syncError" TEXT,
    "syncedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contribution_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contribution_events_syncStatus_receivedAt_idx" ON "contribution_events"("syncStatus", "receivedAt");

-- CreateIndex
CREATE INDEX "contribution_events_websiteId_occurredAt_idx" ON "contribution_events"("websiteId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "contribution_events_organizationId_provider_eventKey_key" ON "contribution_events"("organizationId", "provider", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "integrations_webhookKeyHash_key" ON "integrations"("webhookKeyHash");

-- CreateIndex
CREATE UNIQUE INDEX "organization_integrations_webhookKeyHash_key" ON "organization_integrations"("webhookKeyHash");

-- AddForeignKey
ALTER TABLE "contribution_events" ADD CONSTRAINT "contribution_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contribution_events" ADD CONSTRAINT "contribution_events_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

