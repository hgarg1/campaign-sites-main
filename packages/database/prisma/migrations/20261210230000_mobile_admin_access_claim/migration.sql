-- MOB-27: the platform-admin workspace in the mobile app (docs/MOBILE_APP_PLAN.md §15).
-- Its own category, so no role gets it with mobile:* (Mobile App Operations).
-- Opt-in per role; decided 2026-12-10: Global_Admin only, to start. The app's
-- admin routes (/api/mobile/admin) also need a passkey session and the action's
-- own claim.
--
-- Mirrors apps/web/config/system-admin-portal-claims.json. Idempotent.

INSERT INTO "system_admin_permissions"
  (id, claim, description, category, action, "operationType", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'system_admin_portal:mobile_admin:access', 'Use the platform-admin workspace in the mobile app (passkey sessions only; each action still needs its own claim)', 'mobile_admin', 'access', 'READ', NOW(), NOW())
ON CONFLICT (claim) DO NOTHING;

-- Global_Admin holds every claim by definition.
INSERT INTO "system_admin_role_permissions" (id, "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, r.id, p.id, NOW()
FROM "system_admin_roles" r
JOIN "system_admin_permissions" p ON p.claim IN (
  'system_admin_portal:mobile_admin:access'
)
WHERE r.name = 'Global_Admin'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
