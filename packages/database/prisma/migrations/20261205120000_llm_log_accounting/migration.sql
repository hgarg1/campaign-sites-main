-- AlterTable
ALTER TABLE "llm_logs" ADD COLUMN     "costUsd" DECIMAL(10,6),
ADD COLUMN     "error" TEXT,
ADD COLUMN     "generationId" TEXT,
ADD COLUMN     "inputTokens" INTEGER,
ADD COLUMN     "organizationId" TEXT,
ADD COLUMN     "outputTokens" INTEGER,
ADD COLUMN     "redactedAt" TIMESTAMP(3),
ADD COLUMN     "stage" TEXT;

-- CreateIndex
CREATE INDEX "llm_logs_organizationId_createdAt_idx" ON "llm_logs"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "llm_logs_buildJobId_idx" ON "llm_logs"("buildJobId");

