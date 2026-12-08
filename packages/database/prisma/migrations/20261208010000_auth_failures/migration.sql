-- Failed password attempts, for limiting guesses at login and password change.

-- CreateTable
CREATE TABLE "auth_failures" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_failures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auth_failures_kind_subject_createdAt_idx" ON "auth_failures"("kind", "subject", "createdAt");

-- CreateIndex
CREATE INDEX "auth_failures_createdAt_idx" ON "auth_failures"("createdAt");
