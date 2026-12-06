-- PW-307: malware scan outcome per private upload.
ALTER TABLE "stored_files" ADD COLUMN "scanStatus" TEXT NOT NULL DEFAULT 'unscanned',
ADD COLUMN "scannedAt" TIMESTAMP(3);
