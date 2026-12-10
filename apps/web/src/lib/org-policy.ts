/**
 * Parent Tenant Policy Engine
 *
 * Resolves the combined effective restrictions for an org by merging:
 *  1. System admin policies (from system-policy.ts)
 *  2. Parent org inherited policies (OrgInheritedPolicy rows)
 *
 * Rule precedence: DENY beats ALLOW at same specificity; more specific actions
 * beat wildcards. System policies are evaluated first — if they deny, parent
 * policies cannot override (system admins have final say).
 */

import { prisma } from '@/lib/database';
import { cacheGet, cacheSet, cacheDel } from '@/lib/redis';

export interface PolicyRule {
  resource: string;
  actions: string[];
  allow: boolean;
}

export interface EffectiveRestrictions {
  /**
   * Combined ordered list of rules (system + all ancestor parent policies).
   * Evaluate top-to-bottom: first match wins per resource+action pair.
   */
  rules: PolicyRule[];
  /** 'system' | orgId of the policy source */
  sources: string[];
  /** ADD-3: the parent-org rules alone, closest ancestor first, each with the org that set it. */
  parentPolicies?: { orgId: string; rules: PolicyRule[] }[];
}

export interface PolicyCheckResult {
  allowed: boolean;
  reason?: string;
  source?: string; // 'system' | orgId
}

// ─── Cache helpers ────────────────────────────────────────────────────────────

const CACHE_TTL = 60; // seconds
function cacheKey(orgId: string) { return `org-policy:effective:${orgId}`; }

export async function invalidateOrgPolicyCache(orgId: string) {
  await cacheDel(cacheKey(orgId));
}

export async function invalidateDescendantCaches(orgId: string) {
  const { prisma: db } = await import('@/lib/database');
  const rows = await db.organizationAncestry.findMany({
    where: { ancestorId: orgId },
    select: { descendantId: true },
  });
  await Promise.all([
    cacheDel(cacheKey(orgId)),
    ...rows.map((r) => cacheDel(cacheKey(r.descendantId))),
  ]);
}

// ─── Rule evaluation ──────────────────────────────────────────────────────────

const NAME = /^[a-z*][a-z0-9_*-]{0,63}$/i;

/**
 * ADD-3: a rule list in the shape the engine reads, or an Error saying what is
 * wrong. Policies are checked when they are written, so a malformed one cannot
 * lock an org out of everything in a way that reads as an outage.
 */
export function validatePolicyRules(input: unknown): PolicyRule[] | Error {
  if (!Array.isArray(input)) return new Error('rules must be an array');
  if (input.length > 200) return new Error('A policy can have at most 200 rules');
  const out: PolicyRule[] = [];
  for (const [i, r] of input.entries()) {
    const rule = r as Partial<PolicyRule> | null;
    if (!rule || typeof rule !== 'object') return new Error(`Rule ${i + 1} is not an object`);
    if (typeof rule.resource !== 'string' || !NAME.test(rule.resource)) return new Error(`Rule ${i + 1} needs a resource name`);
    if (!Array.isArray(rule.actions) || rule.actions.length === 0 || !rule.actions.every((a) => typeof a === 'string' && NAME.test(a))) {
      return new Error(`Rule ${i + 1} needs a list of action names`);
    }
    if (typeof rule.allow !== 'boolean') return new Error(`Rule ${i + 1} must say allow: true or false`);
    out.push({ resource: rule.resource, actions: [...rule.actions], allow: rule.allow });
  }
  return out;
}

/** Stored rules as the engine reads them; a malformed store throws, and the check then refuses. */
function parsePolicyRules(stored: unknown): PolicyRule[] {
  const rules = validatePolicyRules(stored);
  if (rules instanceof Error) throw rules;
  return rules;
}

function matchesRule(rule: PolicyRule, resource: string, action: string): boolean {
  if (rule.resource !== resource && rule.resource !== '*') return false;
  return rule.actions.includes(action) || rule.actions.includes('*');
}

/**
 * Evaluates an ordered list of rules (first match wins).
 * Returns the first matching rule's allow/deny decision.
 */
function evalRules(rules: PolicyRule[], resource: string, action: string): { matched: boolean; allow: boolean } {
  for (const rule of rules) {
    if (matchesRule(rule, resource, action)) {
      return { matched: true, allow: rule.allow };
    }
  }
  return { matched: false, allow: true };
}

// ─── Fetch ancestor policies ──────────────────────────────────────────────────

async function loadAncestorPolicies(orgId: string): Promise<{ orgId: string; rules: PolicyRule[] }[]> {
  // Get all ancestors ordered by depth (closest first)
  const ancestorRows = await prisma.organizationAncestry.findMany({
    where: { descendantId: orgId },
    orderBy: { depth: 'asc' },
    select: { ancestorId: true, depth: true },
  });

  if (ancestorRows.length === 0) return [];

  const ancestorIds = ancestorRows.map((r) => r.ancestorId);

  const policies = await prisma.orgInheritedPolicy.findMany({
    where: { parentOrgId: { in: ancestorIds }, targetOrgId: orgId },
  });

  if (policies.length === 0) return [];

  // Sort by depth — closest ancestor's policy takes priority
  const depthMap = new Map(ancestorRows.map((r) => [r.ancestorId, r.depth]));
  policies.sort((a, b) => (depthMap.get(a.parentOrgId) ?? 999) - (depthMap.get(b.parentOrgId) ?? 999));

  return policies.map((p) => ({
    orgId: p.parentOrgId,
    rules: p.rules as unknown as PolicyRule[],
  }));
}

// ─── Main resolver ────────────────────────────────────────────────────────────

export async function resolveEffectiveRestrictions(orgId: string): Promise<EffectiveRestrictions> {
  const cached = await cacheGet<EffectiveRestrictions>(cacheKey(orgId));
  // An entry cached before parentPolicies existed is read again.
  if (cached?.parentPolicies) return cached;

  // Load system policy
  const { getOrgEffectivePolicy } = await import('@/lib/system-policy');
  const sysPolicy = await getOrgEffectivePolicy(orgId);
  const sysRules: PolicyRule[] = (sysPolicy?.merged ?? []) as PolicyRule[];

  // Load ancestor (parent org) policies
  const ancestorPolicies = await loadAncestorPolicies(orgId);

  const allRules: PolicyRule[] = [
    ...sysRules,
    ...ancestorPolicies.flatMap((p) => p.rules),
  ];

  const sources = [
    ...(sysRules.length > 0 ? ['system'] : []),
    ...ancestorPolicies.map((p) => p.orgId),
  ];

  const result: EffectiveRestrictions = { rules: allRules, sources, parentPolicies: ancestorPolicies };

  await cacheSet(cacheKey(orgId), result, CACHE_TTL);

  return result;
}

/**
 * Check whether a specific resource+action is allowed for an org.
 * Stacks system policy AND parent org policies.
 *
 * ADD-3: the system layer is decided by `checkSystemPolicy` (an explicit deny
 * beats an explicit allow, which beats a wildcard deny), so this check and
 * `enforceSystemPolicy` can never disagree about it. The parent-org rules
 * follow, first match wins, closest ancestor first, and a denial names the
 * org that set it. If either layer cannot be read the action is refused:
 * a policy that cannot be read must not let a restricted action through.
 */
export async function checkOrgPolicy(
  orgId: string,
  resource: string,
  action: string
): Promise<PolicyCheckResult> {
  try {
    const { checkSystemPolicy } = await import('@/lib/system-policy');
    const sys = await checkSystemPolicy(orgId, resource, action);
    if (!sys.allowed) {
      return { allowed: false, reason: sys.reason ?? `${resource}.${action} is restricted`, source: 'system' };
    }
    // Each parent's policy is read on its own (first match wins inside it). A
    // denial by any ancestor stands: a closer parent cannot lift a restriction
    // a grandparent set. The closest denying ancestor is named.
    const { parentPolicies = [] } = await resolveEffectiveRestrictions(orgId);
    for (const policy of parentPolicies) {
      const { matched, allow } = evalRules(parsePolicyRules(policy.rules), resource, action);
      if (matched && !allow) return { allowed: false, reason: `${resource}.${action} is restricted`, source: policy.orgId };
    }
    return { allowed: true };
  } catch {
    return { allowed: false, reason: 'The organization policy could not be checked. Try again in a moment.', source: 'unavailable' };
  }
}
