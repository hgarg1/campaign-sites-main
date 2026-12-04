-- Private storage for uploads that used to be written under public/uploads,
-- where intake briefs, compliance documents and job-application CVs were
-- downloadable by anyone with the URL (and writes failed on Vercel's read-only
-- filesystem).
CREATE TABLE "stored_files" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stored_files_purpose_createdAt_idx" ON "stored_files"("purpose", "createdAt");
