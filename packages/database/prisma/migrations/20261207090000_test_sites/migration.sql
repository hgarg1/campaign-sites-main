-- PW-415: sites built to test the platform carry test-site notices.

-- AlterTable
ALTER TABLE "websites" ADD COLUMN     "testSite" BOOLEAN NOT NULL DEFAULT false;

