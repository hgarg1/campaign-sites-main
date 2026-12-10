-- ADD-6 (docs/SITE_ADDITIONS_PLAN.md): the site-additions queue has its own claims, so a
-- role can triage tenant requests without being able to build or scope components, and
-- putting a component in every org's catalogue is a separate grant again.
--
-- Mirrors apps/web/config/system-admin-portal-claims.json. Idempotent.

INSERT INTO "system_admin_permissions"
  (id, claim, description, category, action, "operationType", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'system_admin_portal:additions:read', 'See the site-additions queue and each request: prompt, photos, fit result and org', 'additions', 'read', 'READ', NOW(), NOW()),
  (gen_random_uuid()::text, 'system_admin_portal:additions:triage', 'Reply to, send back, decline (with a reason) or re-run the fit of a site-addition request', 'additions', 'triage', 'WRITE', NOW(), NOW()),
  (gen_random_uuid()::text, 'system_admin_portal:additions:build', 'Accept a component brief, link the component that was built, scope it to the tenant, and sign off its first use', 'additions', 'build', 'WRITE', NOW(), NOW()),
  (gen_random_uuid()::text, 'system_admin_portal:additions:catalog', 'Add a component to every organization''s catalogue, or promote a scoped one', 'additions', 'catalog', 'WRITE', NOW(), NOW())
ON CONFLICT (claim) DO NOTHING;

-- Global_Admin holds every claim by definition.
INSERT INTO "system_admin_role_permissions" (id, "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, r.id, p.id, NOW()
FROM "system_admin_roles" r
JOIN "system_admin_permissions" p ON p.claim IN (
  'system_admin_portal:additions:read',
  'system_admin_portal:additions:triage',
  'system_admin_portal:additions:build',
  'system_admin_portal:additions:catalog'
)
WHERE r.name = 'Global_Admin'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
