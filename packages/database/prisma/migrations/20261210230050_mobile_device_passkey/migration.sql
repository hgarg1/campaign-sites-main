-- MOB-27: the passkey an app session signed in with, so revoking the passkey
-- ends that session's admin access (lib/mobile-admin). Nullable: sessions from
-- before it have none, and must sign in with a passkey again to use the admin
-- workspace.
ALTER TABLE "mobile_devices" ADD COLUMN IF NOT EXISTS "passkeyCredentialId" TEXT;
