-- CreateEnum
CREATE TYPE "SupporterMessageStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "supporter_messages" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "releaseId" TEXT,
    "status" "SupporterMessageStatus" NOT NULL DEFAULT 'PENDING',
    "name" TEXT NOT NULL,
    "town" TEXT,
    "message" TEXT NOT NULL,
    "consentText" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,

    CONSTRAINT "supporter_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supporter_messages_websiteId_status_reviewedAt_idx" ON "supporter_messages"("websiteId", "status", "reviewedAt");

-- CreateIndex
CREATE INDEX "supporter_messages_websiteId_status_createdAt_idx" ON "supporter_messages"("websiteId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "supporter_messages_websiteId_ipHash_createdAt_idx" ON "supporter_messages"("websiteId", "ipHash", "createdAt");

-- AddForeignKey
ALTER TABLE "supporter_messages" ADD CONSTRAINT "supporter_messages_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
