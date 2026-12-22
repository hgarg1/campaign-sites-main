import { waitUntil } from '@vercel/functions';
import { prisma } from '@/lib/database';
import { publishSoon, securityFor } from '@/lib/live-publish';
import { liveBusOn } from '@/lib/live-bus';

/**
 * PUSH-6: publish topics that need a lookup first (a child's co-owners, a website's
 * organization) without the response waiting for that lookup. The lookup and the publish
 * run on after the response, kept alive by `waitUntil` as `publishSoon` is. Never throws
 * or rejects: a failed lookup publishes nothing.
 */
export function publishAfter(lookup: () => Promise<string[]>): void {
  // No bus (a preview, tests, local dev): nobody would hear it, so no lookup either.
  if (!liveBusOn()) return;
  let run: Promise<void>;
  try {
    run = lookup()
      .then((list) => (list.length > 0 ? publishSoon(...list) : undefined))
      .then(
        () => undefined,
        () => undefined,
      );
  } catch {
    return;
  }
  try {
    waitUntil(run);
  } catch {
    // Outside a request: it runs on its own.
  }
}

/**
 * The organizations that actively own `childOrgId`: the co-owners who vote on its proposals
 * and list them on their governance pages. The same query as the admin force-resolve.
 */
export async function activeOwnerIds(childOrgId: string): Promise<string[]> {
  const owners = await prisma.organizationOwnership.findMany({
    where: { childOrgId, status: 'ACTIVE' },
    select: { parentOrgId: true },
  });
  return owners.map((o) => o.parentOrgId);
}

/**
 * The organizations directly above this one (its parent and every active owner), whose hierarchy
 * pages show its status: the same lookup as lib/admin-org-status-route's `orgsAbove`.
 */
export async function orgIdsAbove(orgId: string): Promise<string[]> {
  const [org, owners] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { parentId: true } }),
    activeOwnerIds(orgId),
  ]);
  return [...new Set([org?.parentId, ...owners].filter((id): id is string => !!id))];
}

/** PUSH-12: `admin:security` when any of these people is (or, deleted, was) a platform admin. For `publishAfter`. */
export async function securityTopicsOf(...userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const admin = await prisma.user.findFirst({ where: { id: { in: userIds }, role: { in: ['ADMIN', 'GLOBAL_ADMIN'] } }, select: { role: true } });
  return securityFor(admin?.role);
}

/** The organization a website belongs to, or null. */
export async function websiteOrgId(websiteId: string): Promise<string | null> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { organizationId: true } });
  return site?.organizationId ?? null;
}
