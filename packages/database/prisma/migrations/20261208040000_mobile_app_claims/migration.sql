-- Mobile App Operations (replaces the system-admin "Desktop App" page): its own
-- claims, so a role can see the Expo pipeline without being able to start a
-- store release or an over-the-air update. See docs/MOBILE_APP_PLAN.md.
--
-- Mirrors apps/web/public/system-admin-portal-claims.json. Idempotent.

INSERT INTO "system_admin_permissions"
  (id, claim, description, category, action, "operationType", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'system_admin_portal:mobile:read', 'View Mobile App Operations: pipeline configuration, builds and releases', 'mobile', 'read', 'READ', NOW(), NOW()),
  (gen_random_uuid()::text, 'system_admin_portal:mobile:release', 'Start a mobile store release (Expo release workflow)', 'mobile', 'release', 'WRITE', NOW(), NOW()),
  (gen_random_uuid()::text, 'system_admin_portal:mobile:update', 'Start an over-the-air update or change its rollout (Expo hotfix workflow)', 'mobile', 'update', 'WRITE', NOW(), NOW())
ON CONFLICT (claim) DO NOTHING;

-- Global_Admin holds every claim by definition.
INSERT INTO "system_admin_role_permissions" (id, "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, r.id, p.id, NOW()
FROM "system_admin_roles" r
JOIN "system_admin_permissions" p ON p.claim IN (
  'system_admin_portal:mobile:read',
  'system_admin_portal:mobile:release',
  'system_admin_portal:mobile:update'
)
WHERE r.name = 'Global_Admin'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
