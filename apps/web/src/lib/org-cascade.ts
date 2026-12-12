import type { OrganizationStatus, SiteMode } from '@prisma/client';
import { revalidateSite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';

/**
 * PW-302: sites follow their org's effective status. When an org is
 * suspended, deactivated, reactivated or moved in the tree, every site of the
 * org and of every org below it is set from that org's effective status: the
 * worst of its own status and its ancestors' (the rule in getEffectiveStatus,
 * so a site with two co-parents stays down while either parent is suspended).
 *
 * A site taken down here keeps the mode it had in `modeBeforeSuspension` and
 * gets it back when its org is active again. A site suspended by hand has no
 * saved mode and stays suspended.
 */

/** Renderer purges at once. */
const PURGE_CONCURRENCY = 8;

/** The org and every org below it, nearest first. */
export async function cascadeOrgIds(orgId: string): Promise<string[]> {
  const rows = await prisma.organizationAncestry.findMany({
    where: { ancestorId: orgId },
    orderBy: [{ depth: 'asc' }, { descendantId: 'asc' }],
    select: { descendantId: true },
  });
  return [...new Set([orgId, ...rows.map((r) => r.descendantId)])];
}

/** The same rule as getEffectiveStatus: deactivated anywhere wins, then suspended anywhere, then the org's own. */
export function combineStatus(own: OrganizationStatus, ancestors: OrganizationStatus[]): OrganizationStatus {
  if (own === 'DEACTIVATED' || ancestors.includes('DEACTIVATED')) return 'DEACTIVATED';
  if (ancestors.includes('SUSPENDED')) return 'SUSPENDED';
  return own;
}

/** Effective status of many orgs in two queries. Orgs that no longer exist are left out. */
export async function effectiveStatuses(orgIds: string[]): Promise<Map<string, OrganizationStatus>> {
  const [orgs, ancestry] = await Promise.all([
    prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, ownStatus: true } }),
    prisma.organizationAncestry.findMany({
      where: { descendantId: { in: orgIds }, depth: { gt: 0 } },
      select: { descendantId: true, ancestor: { select: { ownStatus: true } } },
    }),
  ]);
  const above = new Map<string, OrganizationStatus[]>();
  for (const row of ancestry) {
    const list = above.get(row.descendantId) ?? [];
    list.push(row.ancestor.ownStatus);
    above.set(row.descendantId, list);
  }
  return new Map(orgs.map((o) => [o.id, combineStatus(o.ownStatus, above.get(o.id) ?? [])]));
}

export interface CascadeBatchResult {
  suspended: number;
  restored: number;
  /** Sites the renderer could not be told about; they update when their cache expires. */
  purgeFailed: number;
}

function byMode<T extends { id: string }>(rows: T[], mode: (row: T) => SiteMode | null): Map<SiteMode, string[]> {
  const out = new Map<SiteMode, string[]>();
  for (const row of rows) {
    const m = mode(row);
    if (!m) continue;
    out.set(m, [...(out.get(m) ?? []), row.id]);
  }
  return out;
}

/**
 * Sets the sites of these orgs from their effective status and tells the
 * renderer. Safe to run twice: each update is conditional on the mode it
 * read, so a second run finds nothing to change.
 */
export async function applyOrgStatus(orgIds: string[]): Promise<CascadeBatchResult> {
  if (!orgIds.length) return { suspended: 0, restored: 0, purgeFailed: 0 };
  const statuses = await effectiveStatuses(orgIds);
  const down = orgIds.filter((id) => statuses.has(id) && statuses.get(id) !== 'ACTIVE');
  const up = orgIds.filter((id) => statuses.get(id) === 'ACTIVE');

  // Purged: every site it tried, as one changed meanwhile is worth a fresh copy too. Counted: what was
  // written, as a site whose mode changed between the read and the write is skipped by the write.
  const changed: string[] = [];
  let suspended = 0;
  let restored = 0;

  if (down.length) {
    const sites = await prisma.website.findMany({
      where: { organizationId: { in: down }, mode: { not: 'SUSPENDED' } },
      select: { id: true, mode: true },
    });
    for (const [mode, ids] of byMode(sites, (s) => s.mode)) {
      const { count } = await prisma.website.updateMany({ where: { id: { in: ids }, mode }, data: { mode: 'SUSPENDED', modeBeforeSuspension: mode, modeChangedAt: new Date() } });
      suspended += count;
      changed.push(...ids);
    }
  }

  if (up.length) {
    const sites = await prisma.website.findMany({
      where: { organizationId: { in: up }, mode: 'SUSPENDED', modeBeforeSuspension: { not: null } },
      select: { id: true, modeBeforeSuspension: true },
    });
    for (const [mode, ids] of byMode(sites, (s) => s.modeBeforeSuspension)) {
      const { count } = await prisma.website.updateMany({
        where: { id: { in: ids }, mode: 'SUSPENDED', modeBeforeSuspension: mode },
        data: { mode, modeBeforeSuspension: null, modeChangedAt: new Date() },
      });
      restored += count;
      changed.push(...ids);
    }
  }

  const purgeFailed = await purgeSites(changed);
  return { suspended, restored, purgeFailed };
}

/** Drops the renderer's copy of each site at once, so a takedown is not served from cache. */
async function purgeSites(websiteIds: string[]): Promise<number> {
  if (!websiteIds.length) return 0;
  const sites = await prisma.website.findMany({
    where: { id: { in: websiteIds } },
    select: { id: true, slug: true, domains: { where: { status: 'ACTIVE' }, select: { hostname: true } } },
  });
  let failed = 0;
  for (let i = 0; i < sites.length; i += PURGE_CONCURRENCY) {
    const results = await Promise.all(
      sites
        .slice(i, i + PURGE_CONCURRENCY)
        .map((s) => revalidateSite({ slug: s.slug, hostnames: s.domains.map((d) => d.hostname) }, { immediate: true })),
    );
    failed += results.filter((ok) => !ok).length;
  }
  if (failed) logger.warn(`The renderer was not told about ${failed} site mode change(s)`, 'org-cascade', { failed });
  return failed;
}
