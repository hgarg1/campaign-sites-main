-- PW-313: Domain Connect discovery and apply events, per DNS provider.
CREATE TABLE "domain_connect_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "domainId" TEXT,
    "hostname" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "domain_connect_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "domain_connect_events_provider_event_idx" ON "domain_connect_events"("provider", "event");
CREATE INDEX "domain_connect_events_createdAt_idx" ON "domain_connect_events"("createdAt");
