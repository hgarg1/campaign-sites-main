-- PW-403: donate link health checks.
ALTER TYPE "NotificationEventType" ADD VALUE 'DONATE_LINK_BROKEN';
ALTER TYPE "NotificationEventType" ADD VALUE 'DONATE_LINK_RECOVERED';

CREATE TABLE "donate_link_health" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastStatusCode" INTEGER,
    "lastReason" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "incidentStartedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "donate_link_health_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "donate_link_health_websiteId_url_key" ON "donate_link_health"("websiteId", "url");
CREATE INDEX "donate_link_health_lastCheckedAt_idx" ON "donate_link_health"("lastCheckedAt");

ALTER TABLE "donate_link_health" ADD CONSTRAINT "donate_link_health_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
