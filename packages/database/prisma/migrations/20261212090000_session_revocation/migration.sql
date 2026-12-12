-- Suspending an account ends its sessions for good: a web sign-in from before
-- the suspension stays signed out after the account is reinstated
-- (lib/session-auth). Nullable: nothing is revoked until an account is suspended.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "sessionsRevokedAt" TIMESTAMP(3);

-- A build's page lists the store submissions that sent it (MOB-34).
CREATE INDEX IF NOT EXISTS "mobile_submissions_buildId_expoCreatedAt_idx" ON "mobile_submissions"("buildId", "expoCreatedAt");

-- Who decided a deactivation: governance DEACTIVATE used to write only the status, so an owner's
-- deactivation looks like Campaign Sites' (suspendedByOrgId empty) and only staff could lift it.
-- Credit the owner of the latest approved DEACTIVATE, if it still owns the organization and
-- Campaign Sites hasn't changed its status since. Touches only unattributed rows, so it can rerun.
UPDATE "organizations" o
SET "suspendedByOrgId" = p."initiatorOrgId",
    "suspendedAt" = COALESCE(o."suspendedAt", p."resolvedAt")
FROM (
  SELECT DISTINCT ON ("childOrgId") "childOrgId", "initiatorOrgId", "resolvedAt"
  FROM "governance_proposals"
  WHERE "actionType" = 'DEACTIVATE' AND "status" = 'APPROVED'
  ORDER BY "childOrgId", "resolvedAt" DESC NULLS LAST
) p
WHERE o."id" = p."childOrgId"
  AND o."ownStatus" = 'DEACTIVATED'
  AND o."suspendedByOrgId" IS NULL
  AND o."deletedAt" IS NULL
  AND EXISTS (
    SELECT 1 FROM "organization_ownerships" w
    WHERE w."parentOrgId" = p."initiatorOrgId" AND w."childOrgId" = o."id" AND w."status" = 'ACTIVE'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "system_admin_audit_logs" a
    WHERE a."resourceId" = o."id"
      AND a."action" IN ('ORGANIZATION_SUSPENDED', 'ORGANIZATION_DEACTIVATED', 'ORGANIZATION_REACTIVATED')
      AND a."createdAt" >= COALESCE(p."resolvedAt", 'epoch'::timestamp)
  );
