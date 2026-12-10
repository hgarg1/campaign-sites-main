import { purgeSite, unpublishWebsite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { removeDomain } from '@/lib/domains/site-domains';
import { platformSiteHost } from '@/lib/site-address';
import { servingWhere } from '@/lib/domains/serving';
import { tombstoneKey } from '@/lib/site-state';
import { carryWebsiteUsage } from '@/lib/billing/budget';
import { STALE_ACTION_MS } from '@/lib/editor-actions';

/**
 * SEO-43: deleting a site and renaming its slug without leaving its old
 * addresses serving stale copies, or handing them, with their links and
 * rankings, to someone else.
 *
 * - Delete: unpublish and purge (the renderer then answers 410, SEO-42), detach
 *   every domain from the renderer project, write tombstones, then delete.
 * - Rename: the old subdomain 308-redirects to the new one for a year.
 * - Either way the old slug is held for a year: no other site can take it.
 */

export const HOLD_MS = 365 * 86_400_000;

const holdUntil = (now: Date) => new Date(now.getTime() + HOLD_MS);

/** Has this site ever been live? (Never-live sites leave nothing behind.) */
async function everLive(site: { id: string; liveReleaseId: string | null }): Promise<boolean> {
  if (site.liveReleaseId) return true;
  return (await prisma.siteRelease.count({ where: { websiteId: site.id, status: { in: ['LIVE', 'SUPERSEDED'] } } })) > 0;
}

/** Is `slug` held for another site (a deleted or renamed one) until its hold ends? */
export async function isSlugHeld(slug: string, forWebsiteId?: string, now = new Date()): Promise<boolean> {
  const t = await prisma.siteTombstone.findUnique({ where: { key: tombstoneKey({ slug }) }, select: { websiteId: true, holdUntil: true } });
  return Boolean(t && t.holdUntil > now && t.websiteId !== forWebsiteId);
}

/** Before a site takes a slug: a tombstone whose hold has ended, or that was this site's own, is cleared. */
async function claimSlug(slug: string, websiteId: string, now: Date): Promise<void> {
  await prisma.siteTombstone.deleteMany({
    where: { key: tombstoneKey({ slug }), OR: [{ websiteId }, { holdUntil: { lte: now } }] },
  });
}

/** Tidies an expired tombstone before a new site is created with the slug. */
export async function releaseExpiredHold(slug: string, now = new Date()): Promise<void> {
  await prisma.siteTombstone.deleteMany({ where: { key: tombstoneKey({ slug }), holdUntil: { lte: now } } });
}

/**
 * Changes a site's slug. A site that has been live keeps its old subdomain as
 * a redirect to the new one, and older redirects are pointed straight at the
 * new one (no chains). Call before the update; `apply` does the update itself.
 */
export async function renameSlug<T>(
  site: { id: string; slug: string; liveReleaseId: string | null },
  slug: string,
  apply: () => Promise<T>,
  now = new Date(),
): Promise<{ ok: true; value: T } | { ok: false; status: 409; error: string }> {
  if (slug === site.slug) return { ok: true, value: await apply() };
  if (await isSlugHeld(slug, site.id, now)) return { ok: false, status: 409, error: 'That slug is already taken' };
  const wasLive = await everLive(site);
  await claimSlug(slug, site.id, now);
  const value = await apply();
  if (wasLive) {
    const to = platformSiteHost(slug);
    const key = tombstoneKey({ slug: site.slug });
    await prisma.siteTombstone.upsert({
      where: { key },
      create: { key, websiteId: site.id, reason: 'renamed', redirectTo: to, holdUntil: holdUntil(now) },
      update: { websiteId: site.id, reason: 'renamed', redirectTo: to, holdUntil: holdUntil(now) },
    });
    await prisma.siteTombstone.updateMany({ where: { websiteId: site.id, reason: 'renamed', redirectTo: platformSiteHost(site.slug) }, data: { redirectTo: to } });
  }
  const hostnames = (await prisma.siteDomain.findMany({ where: { websiteId: site.id, ...servingWhere() }, select: { hostname: true } })).map((d) => d.hostname);
  await purgeSite({ id: site.id, slug: site.slug, hostnames });
  await purgeSite({ id: site.id, slug, hostnames: [] });
  return { ok: true, value };
}

export type DeleteResult =
  | { ok: true }
  | { ok: false; status: 502; error: string; pendingDomains: string[] };

/** A build was admitted between the check and the delete: the delete is rolled back. */
class BuildStarted extends Error {}

/**
 * Deletes a site in the order that leaves nothing serving: unpublish and
 * purge, detach domains, tombstone, delete. When a domain cannot be detached
 * yet the site stays (unpublished, answering 410) and the call can be retried;
 * the hourly sweep keeps trying the detach meanwhile.
 */
export async function deleteWebsite(
  websiteId: string,
  deps: { now?: Date; remove?: typeof removeDomain; unpublish?: typeof unpublishWebsite } = {},
): Promise<DeleteResult | { ok: false; status: 404 | 409; error: string }> {
  const now = deps.now ?? new Date();
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { id: true, slug: true, organizationId: true, liveReleaseId: true, activeRunId: true, domains: { select: { id: true, hostname: true, status: true } } },
  });
  if (!site) return { ok: false, status: 404, error: 'Not found' };
  // A running build or editor AI action would keep spending on a site that is gone, past what
  // the month can carry (BILL-5). An AI edit older than the editor's own cutoff died: it does not block.
  if (site.activeRunId) {
    return { ok: false, status: 409, error: 'A build is running for this site. Cancel it, or wait for it to finish, then delete the site.' };
  }
  const recent = new Date(now.getTime() - STALE_ACTION_MS);
  const editing = await prisma.buildJob.findFirst({
    where: {
      websiteId: site.id,
      stage: 'EDITOR',
      OR: [
        { status: 'IN_PROGRESS', startedAt: { gte: recent } },
        { status: 'PENDING', createdAt: { gte: recent } },
      ],
    },
    select: { id: true },
  });
  if (editing) {
    return { ok: false, status: 409, error: 'An AI edit is running for this site. Wait a few minutes for it to finish, then delete the site.' };
  }
  const wasLive = await everLive(site);

  // 1. Unpublish, so the site stops serving even if the rest has to wait.
  if (site.liveReleaseId) {
    const off = await (deps.unpublish ?? unpublishWebsite)(site);
    if (!off.ok) return { ok: false, status: 409, error: off.error };
  }

  // 2. Tombstones first, so the purged addresses answer 410 rather than 404.
  if (wasLive) {
    const keys = [tombstoneKey({ slug: site.slug }), ...site.domains.map((d) => tombstoneKey({ host: d.hostname }))];
    for (const key of keys) {
      await prisma.siteTombstone.upsert({
        where: { key },
        create: { key, websiteId: site.id, reason: 'deleted', holdUntil: holdUntil(now) },
        update: { websiteId: site.id, reason: 'deleted', redirectTo: null, holdUntil: holdUntil(now) },
      });
    }
    // Earlier renames of this site now end at a 410, not at a redirect to a deleted site.
    await prisma.siteTombstone.updateMany({ where: { websiteId: site.id, reason: 'renamed' }, data: { reason: 'deleted', redirectTo: null } });
  }
  await purgeSite({ id: site.id, slug: site.slug, hostnames: site.domains.map((d) => d.hostname) });

  // 3. Detach every domain from the renderer project.
  const remove = deps.remove ?? removeDomain;
  const pendingDomains: string[] = [];
  for (const d of site.domains) {
    const r = await remove({ id: site.id }, d.id);
    if (r.ok) pendingDomains.push(...r.value.pending);
    else if (r.status !== 404) pendingDomains.push(d.hostname);
  }
  if (pendingDomains.length) {
    return {
      ok: false,
      status: 502,
      error: 'The site is offline, but we could not disconnect all of its domains yet. Try deleting it again in a few minutes.',
      pendingDomains: [...new Set(pendingDomains)],
    };
  }

  // 4. Delete, keeping this month's builds and model spend on the org (BILL-5):
  // the site's build jobs go with it, and the plan's monthly caps must not reset.
  // Only while no build has started since the check above.
  const deleted = await prisma.$transaction(async (tx) => {
    await carryWebsiteUsage(tx, { id: site.id, organizationId: site.organizationId }, now);
    const { count } = await tx.website.deleteMany({ where: { id: site.id, activeRunId: null } });
    if (count !== 1) throw new BuildStarted();
    return true;
  }).catch((e: unknown) => {
    if (e instanceof BuildStarted) return false;
    throw e;
  });
  if (!deleted) return { ok: false, status: 409, error: 'A build started for this site. Cancel it, or wait for it to finish, then delete the site.' };
  return { ok: true };
}
