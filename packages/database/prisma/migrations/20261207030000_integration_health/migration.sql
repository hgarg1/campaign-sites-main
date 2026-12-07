-- PW-402: credential health on website and org integrations.
ALTER TABLE "integrations" ADD COLUMN "healthStatus" TEXT NOT NULL DEFAULT 'unchecked',
ADD COLUMN "healthMessage" TEXT,
ADD COLUMN "lastHealthAt" TIMESTAMP(3);

ALTER TABLE "organization_integrations" ADD COLUMN "healthStatus" TEXT NOT NULL DEFAULT 'unchecked',
ADD COLUMN "healthMessage" TEXT,
ADD COLUMN "lastHealthAt" TIMESTAMP(3);
