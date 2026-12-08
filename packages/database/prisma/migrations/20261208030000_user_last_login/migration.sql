-- Last successful sign-in, stamped by password login, passkey sign-in and invite signup.
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "lastLoginAt" TIMESTAMP(3);
