/**
 * member-policy.ts
 *
 * Per-member permission enforcement that combines:
 *   1. Effective org policy (system + parent org) — always the ceiling
 *   2. The member's base role defaults (OWNER = all, ADMIN = all, MEMBER = websites only)
 *   3. The member's custom role permissions (if assigned) — acts as a precise allow-list
 *
 * Usage:
 *   const allowed = await checkMemberPermission(orgId, userId, 'websites', 'create');
 *   if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
 */

import { prisma } from '@/lib/database';
import { checkSystemPolicy } from '@/lib/system-policy';
import { checkOrgPolicy } from '@/lib/org-policy';

interface PermissionEntry {
  resource: string;
  actions: string[];
}

/**
 * Default permissions for MEMBER base role.
 * OWNERs and ADMINs have access to everything not blocked by policy.
 */
const MEMBER_DEFAULT_PERMISSIONS: PermissionEntry[] = [
  // `moderate` (PW-219): members can publish the whole site, so they can approve wall messages too.
  { resource: 'websites', actions: ['read', 'create', 'update', 'publish', 'moderate'] },
];

const PERMISSION_NAME = /^(?:\*|[a-z][a-z0-9_-]{0,63})$/;

/** Why a custom role's permission list cannot be stored, or null when it is well formed. */
export function permissionEntriesError(input: unknown): string | null {
  if (!Array.isArray(input)) return 'permissions must be a list';
  if (input.length > 50) return 'A role can have at most 50 permission entries';
  for (const [i, e] of input.entries()) {
    const entry = e as Partial<PermissionEntry> | null;
    if (!entry || typeof entry !== 'object' || typeof entry.resource !== 'string' || !PERMISSION_NAME.test(entry.resource)) {
      return `Permission ${i + 1} needs a resource name`;
    }
    if (!Array.isArray(entry.actions) || entry.actions.length > 30 || !entry.actions.every((a) => typeof a === 'string' && PERMISSION_NAME.test(a))) {
      return `Permission ${i + 1} needs a list of action names`;
    }
  }
  return null;
}

function matchesDefault(permissions: PermissionEntry[], resource: string, action: string): boolean {
  return permissions.some(
    p => p.resource === resource && (p.actions.includes('*') || p.actions.includes(action))
  );
}

/**
 * Layer 2 on its own: does the member's base role (or custom role) grant this?
 * Callers must check the policy ceiling (layer 1) separately; this answers only
 * for the role, so it can be paired with `enforceSystemPolicy`, which explains
 * a policy denial to the user rather than returning a bare boolean.
 */
export function memberRoleAllows(
  member: {
    role: string;
    customRole?: { permissions: unknown } | null;
  },
  resource: string,
  action: string
): boolean {
  // OWNERs and ADMINs pass if policy allows
  if (member.role === 'OWNER' || member.role === 'ADMIN') return true;

  // MEMBER with custom role: check custom role permission list
  if (member.customRole) {
    const perms = Array.isArray(member.customRole.permissions)
      ? (member.customRole.permissions as PermissionEntry[])
      : [];
    return matchesDefault(perms, resource, action);
  }

  // MEMBER without custom role: use default MEMBER permissions
  return matchesDefault(MEMBER_DEFAULT_PERMISSIONS, resource, action);
}

/**
 * Check if a member is allowed to perform action on resource.
 * Returns true = allowed, false = denied.
 *
 * Fails CLOSED on policy engine errors, matching `enforceSystemPolicy`: failing
 * open would mean a database hiccup silently lifts every system and parent-org
 * restriction.
 */
export async function checkMemberPermission(
  orgId: string,
  userId: string,
  resource: string,
  action: string
): Promise<boolean> {
  try {
    // Layer 1: effective policy ceiling — always checked first
    const [sysResult, orgResult] = await Promise.all([
      checkSystemPolicy(orgId, resource, action),
      checkOrgPolicy(orgId, resource, action),
    ]);

    if (!sysResult.allowed || !orgResult.allowed) return false;

    // Layer 2: member role + custom role
    const member = await prisma.organizationMember.findFirst({
      where: { userId, organizationId: orgId },
      include: { customRole: true },
    });

    if (!member) return false;

    return memberRoleAllows(member, resource, action);
  } catch {
    return false;
  }
}

/**
 * Returns the full set of permissions for a member, already intersected with effective policy.
 * Used by the member detail drawer to render a permission grid.
 */
export async function getMemberEffectivePermissions(
  orgId: string,
  userId: string
): Promise<{ resource: string; action: string; allowed: boolean; reason: string }[]> {
  const ALL_PERMISSIONS: Array<{ resource: string; action: string }> = [
    { resource: 'websites', action: 'read' },
    { resource: 'websites', action: 'create' },
    { resource: 'websites', action: 'update' },
    { resource: 'websites', action: 'publish' },
    { resource: 'websites', action: 'delete' },
    { resource: 'websites', action: 'moderate' },
    // PW-209: who may approve a release before it goes live. Not in MEMBER's defaults: owners, admins, or a custom role.
    { resource: 'websites', action: 'approve' },
    // ADD-5 (A1): ask for a site addition. Owners and admins, or a custom role; not MEMBER's defaults.
    { resource: 'websites', action: 'request_addition' },
    { resource: 'members', action: 'read' },
    { resource: 'members', action: 'invite' },
    { resource: 'members', action: 'update' },
    { resource: 'members', action: 'remove' },
    { resource: 'settings', action: 'read' },
    { resource: 'settings', action: 'update' },
    { resource: 'branding', action: 'read' },
    { resource: 'branding', action: 'update' },
    { resource: 'integrations', action: 'read' },
    { resource: 'integrations', action: 'update' },
    { resource: 'submissions', action: 'read' },
    { resource: 'submissions', action: 'export' },
    { resource: 'billing', action: 'read' },
    { resource: 'billing', action: 'update' },
  ];

  const member = await prisma.organizationMember.findFirst({
    where: { userId, organizationId: orgId },
    include: { customRole: true },
  }).catch(() => null);

  if (!member) return [];

  const results = await Promise.all(
    ALL_PERMISSIONS.map(async ({ resource, action }) => {
      try {
        const [sys, org] = await Promise.all([
          checkSystemPolicy(orgId, resource, action),
          checkOrgPolicy(orgId, resource, action),
        ]);

        if (!sys.allowed) return { resource, action, allowed: false, reason: 'System policy' };
        if (!org.allowed) return { resource, action, allowed: false, reason: org.source === 'unavailable' ? 'Policy unavailable' : org.source === 'system' ? 'System policy' : 'Parent org policy' };

        if (member.role === 'OWNER' || member.role === 'ADMIN') {
          return { resource, action, allowed: true, reason: `Base role: ${member.role}` };
        }

        if (member.customRole) {
          const perms = member.customRole.permissions as unknown as PermissionEntry[];
          const allowed = matchesDefault(perms, resource, action);
          return { resource, action, allowed, reason: allowed ? `Custom role: ${member.customRole.name}` : 'Not in custom role' };
        }

        const allowed = matchesDefault(MEMBER_DEFAULT_PERMISSIONS, resource, action);
        return { resource, action, allowed, reason: allowed ? 'Default MEMBER access' : 'Default MEMBER restriction' };
      } catch {
        // Display only, but it must not claim a permission the routes would refuse.
        return { resource, action, allowed: false, reason: 'Policy unavailable' };
      }
    })
  );

  return results;
}
