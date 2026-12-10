-- BILL-3 (docs/BILLING_PLAN.md): billing has its own claims, so a role can see
-- subscriptions without comping an org, and editing the plan catalogue (every
-- org's limits) is a separate grant again.
--
-- Mirrors apps/web/config/system-admin-portal-claims.json. Idempotent.

INSERT INTO "system_admin_permissions"
  (id, claim, description, category, action, "operationType", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'system_admin_portal:billing:read', 'See plans, each organization''s plan, standing, overrides and Stripe ids, and billing totals', 'billing', 'read', 'READ', NOW(), NOW()),
  (gen_random_uuid()::text, 'system_admin_portal:billing:write', 'Comp an organization, add or revoke an override, extend grace, bill an organization through an ancestor, set up an invoiced subscription', 'billing', 'write', 'WRITE', NOW(), NOW()),
  (gen_random_uuid()::text, 'system_admin_portal:billing:plans', 'Edit the plan catalogue: every plan''s limits and features', 'billing', 'plans', 'WRITE', NOW(), NOW())
ON CONFLICT (claim) DO NOTHING;

-- Global_Admin holds every claim by definition.
INSERT INTO "system_admin_role_permissions" (id, "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, r.id, p.id, NOW()
FROM "system_admin_roles" r
JOIN "system_admin_permissions" p ON p.claim IN (
  'system_admin_portal:billing:read',
  'system_admin_portal:billing:write',
  'system_admin_portal:billing:plans'
)
WHERE r.name = 'Global_Admin'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
