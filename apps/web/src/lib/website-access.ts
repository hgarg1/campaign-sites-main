/**
 * One authorization path for every tenant route under /websites.
 *
 * The routes it replaces each checked membership of `params.orgId` and then
 * read or wrote `where: { id: params.websiteId }` — so a member of org A could
 * read, publish, rename or delete org B's website by putting A's id in the URL
 * and B's website id after it. They also used hard-coded OWNER/ADMIN checks,
 * so the policy engine (system policies, parent-org restrictions, custom
 * roles) was never consulted for websites.
 *
 * This helper:
 *   1. authenticates the session,
 *   2. requires direct membership of the org,
 *   3. refuses writes while the org, or any ancestor, is suspended/deactivated,
 *   4. applies the system + parent-org policy ceiling (fails closed),
 *   5. applies the member's role / custom role,
 *   6. loads the website scoped to the org, so a foreign id is a 404.
 *
 * Every handler must go through it; `website-route-guards.test.ts` enforces that.
 */

import type { Website } from '@prisma/client';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { logger } from '@/lib/logger';
import { memberRoleAllows } from '@/lib/member-policy';
import {
  enforceSystemPolicy,
  getAuthUserId,
  isOrgAccessible,
} from '@/app/api/tenant/auth-utils';

export type WebsitePermission =
  /** PW-219: `moderate` approves or hides visitor content (the supporter wall) on a live site. */
  /** ADD-5: `request_addition` asks for something new on the site (docs/SITE_ADDITIONS_PLAN.md, A1). */
  | { resource: 'websites'; action: 'read' | 'create' | 'update' | 'publish' | 'delete' | 'moderate' | 'approve' | 'request_addition' }
  | { resource: 'integrations'; action: 'read' | 'update' }
  /** PW-116: form submissions hold personal data; MEMBERs need a custom role that grants this. */
  | { resource: 'submissions'; action: 'read' | 'export' };

interface Request {
  orgId: string;
  /** Omit for collection routes (list / create). */
  websiteId?: string;
  permission: WebsitePermission;
}

export type WebsiteAccess =
  | { ok: true; userId: string; website: Website | null }
  | { ok: false; response: NextResponse };

function deny(error: string, status: number, extra?: Record<string, unknown>): WebsiteAccess {
  return { ok: false, response: NextResponse.json({ error, ...extra }, { status }) };
}

export async function authorizeWebsiteRequest(req: Request): Promise<WebsiteAccess> {
  if (!isDatabaseEnabled()) return deny('Database unavailable', 503);

  const userId = await getAuthUserId();
  if (!userId) return deny('Not authenticated', 401);

  const { orgId, websiteId, permission } = req;

  try {
    const member = await prisma.organizationMember.findFirst({
      where: { userId, organizationId: orgId },
      include: { customRole: true },
    });
    if (!member) return deny('Forbidden', 403);

    if (permission.action !== 'read' && !(await isOrgAccessible(orgId))) {
      return deny('This organization is suspended or deactivated', 403, {
        reason: 'org_inactive',
      });
    }

    const policyDenied = await enforceSystemPolicy(orgId, permission.resource, permission.action);
    if (policyDenied) return { ok: false, response: policyDenied };

    if (!memberRoleAllows(member, permission.resource, permission.action)) {
      return deny('Your role does not allow this action', 403, {
        reason: 'role',
        permission: `${permission.resource}:${permission.action}`,
      });
    }

    if (!websiteId) return { ok: true, userId, website: null };

    const website = await prisma.website.findFirst({
      where: { id: websiteId, organizationId: orgId },
    });
    // Same answer whether the site does not exist or belongs to another org,
    // so the response does not confirm that a foreign id is real.
    if (!website) return deny('Not found', 404);

    return { ok: true, userId, website };
  } catch (error) {
    logger.error('Website authorization failed', 'auth', {
      userId,
      orgId,
      websiteId: websiteId ?? null,
      permission: `${permission.resource}:${permission.action}`,
      error: error instanceof Error ? error.message : String(error),
    });
    return deny('Authorization check unavailable, please retry', 503);
  }
}
