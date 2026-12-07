-- PW-407: live-site monitoring.
ALTER TYPE "NotificationEventType" ADD VALUE 'SITE_PROBLEM';
ALTER TYPE "NotificationEventType" ADD VALUE 'SITE_RECOVERED';

CREATE TABLE "site_monitors" (
    "websiteId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'up',
    "problems" JSONB NOT NULL DEFAULT '[]',
    "lastCheckedAt" TIMESTAMP(3),
    "lastStatusCode" INTEGER,
    "lastLatencyMs" INTEGER,
    "servedReleaseId" TEXT,
    "tlsExpiresAt" TIMESTAMP(3),
    "incidentStartedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "site_monitors_pkey" PRIMARY KEY ("websiteId")
);

CREATE TABLE "site_checks" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL,
    "statusCode" INTEGER,
    "latencyMs" INTEGER,
    "problems" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "site_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "site_monitors_lastCheckedAt_idx" ON "site_monitors"("lastCheckedAt");
CREATE INDEX "site_checks_checkedAt_idx" ON "site_checks"("checkedAt");
CREATE INDEX "site_checks_websiteId_checkedAt_idx" ON "site_checks"("websiteId", "checkedAt");

ALTER TABLE "site_monitors" ADD CONSTRAINT "site_monitors_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_checks" ADD CONSTRAINT "site_checks_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
