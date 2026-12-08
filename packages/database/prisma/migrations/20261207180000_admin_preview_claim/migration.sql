-- Admin preview links: a claim of their own, so a role can view websites
-- without being able to issue links to unpublished campaign sites.
--
-- Mirrors apps/web/public/system-admin-portal-claims.json. Idempotent.

INSERT INTO "system_admin_permissions"
  (id, claim, description, category, action, "operationType", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'system_admin_portal:websites:preview', 'Issue preview links to a website''s unpublished release', 'websites', 'preview', 'WRITE', NOW(), NOW())
ON CONFLICT (claim) DO NOTHING;

-- Global_Admin holds every claim by definition.
INSERT INTO "system_admin_role_permissions" (id, "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, r.id, p.id, NOW()
FROM "system_admin_roles" r
JOIN "system_admin_permissions" p ON p.claim = 'system_admin_portal:websites:preview'
WHERE r.name = 'Global_Admin'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
