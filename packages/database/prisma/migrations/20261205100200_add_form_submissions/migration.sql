-- CreateTable
CREATE TABLE "form_submissions" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "releaseId" TEXT,
    "kind" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "emailConsentText" TEXT NOT NULL,
    "smsConsentText" TEXT,
    "smsConsentAt" TIMESTAMP(3),
    "ipHash" TEXT NOT NULL,
    "userAgent" TEXT,
    "pagePath" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "form_submissions_websiteId_createdAt_idx" ON "form_submissions"("websiteId", "createdAt");

-- CreateIndex
CREATE INDEX "form_submissions_websiteId_ipHash_createdAt_idx" ON "form_submissions"("websiteId", "ipHash", "createdAt");

-- AddForeignKey
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

