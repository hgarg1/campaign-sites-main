import type { DomainStatus, Prisma } from '@prisma/client';
import { revalidateSite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { topics } from '@/lib/live-topics';
import { publishTracked } from '@/lib/live-tracked';

/**
 * SEO-45: which custom domains serve a site, and which one is canonical.
 *
 * - An ACTIVE domain serves. A MISCONFIGURED one keeps serving, with the same
 *   canonical, for 14 days after its checks started failing: the check may be
 *   wrong (a CDN in front), and flipping canonicals churns the index. After
 *   that it answers 404 until it works again.
 * - The primary is the canonical host. It is the first domain to go ACTIVE,
 *   and moves to the next serving domain when it stops serving or is removed.
 *   Every other serving host, and the <slug> subdomain, 308-redirect to it
 *   (site-state.ts).
 */
export const MISCONFIGURED_GRACE_MS = 14 * 86_400_000;

/**
 * SEO-45: a domain removed while it served is RETIRED, not detached. For this
 * long it stays attached to the renderer project and every path 308-redirects
 * to the site's main address (site-state.ts), so links and rankings follow;
 * then the hygiene sweep detaches it. The site can release it sooner.
 */
export const RETIRED_HOLD_DAYS = 180;
export const RETIRED_HOLD_MS = RETIRED_HOLD_DAYS * 86_400_000;

/** When a RETIRED domain's hold ends. */
export function holdEndsAt(retiredAt: Date): Date {
  return new Date(retiredAt.getTime() + RETIRED_HOLD_MS);
}

type Serving = { status: DomainStatus | string; misconfiguredAt?: Date | null };

export function serves(d: Serving, now = new Date()): boolean {
  if (d.status === 'ACTIVE') return true;
  return d.status === 'MISCONFIGURED' && d.misconfiguredAt != null && now.getTime() - d.misconfiguredAt.getTime() < MISCONFIGURED_GRACE_MS;
}

/** The same rule as a Prisma filter (a filter only: activation is verification.ts's alone). */
export function servingWhere(now = new Date()): Prisma.SiteDomainWhereInput {
  const graceStart = new Date(now.getTime() - MISCONFIGURED_GRACE_MS);
  return { OR: [{ status: { in: ['ACTIVE'] } }, { status: 'MISCONFIGURED', misconfiguredAt: { gt: graceStart } }] };
}

/**
 * Makes sure the site's primary is a serving domain when it has one: keeps a
 * serving primary, else promotes the serving domain that went ACTIVE first.
 * A primary that is still being set up keeps the flag while nothing serves.
 * Drops the renderer's copies when the canonical host changes. Returns the
 * primary's hostname.
 */
export async function ensurePrimary(websiteId: string, now = new Date()): Promise<string | null> {
  const rows = await prisma.siteDomain.findMany({
    where: { websiteId, status: { notIn: ['REMOVING', 'RETIRED'] } },
    select: { id: true, hostname: true, status: true, isPrimary: true, misconfiguredAt: true },
    orderBy: [{ activatedAt: 'asc' }, { createdAt: 'asc' }],
  });
  const current = rows.find((r) => r.isPrimary);
  if (current && serves(current, now)) return current.hostname;
  const next = rows.find((r) => serves(r, now));
  if (!next) {
    // Nothing serves. A removed primary leaves no flag behind; a pending one keeps it.
    return current?.hostname ?? null;
  }
  await makePrimary(websiteId, next.id);
  return next.hostname;
}

/** Moves the primary flag to `domainId` (one per site: clear first, then set). */
export async function makePrimary(websiteId: string, domainId: string): Promise<void> {
  await prisma.$transaction([
    prisma.siteDomain.updateMany({ where: { websiteId, isPrimary: true, id: { not: domainId } }, data: { isPrimary: false } }),
    prisma.siteDomain.updateMany({ where: { id: domainId, websiteId }, data: { isPrimary: true } }),
  ]);
  // PUSH-12: the platform's websites list shows each site's main address.
  publishTracked(topics.site(websiteId).domains, topics.admin.websites);
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { slug: true, domains: { where: { status: { not: 'REMOVING' } }, select: { hostname: true } } },
  });
  if (!site) return;
  // Every page names the canonical host, so every copy is stale (and a RETIRED host's redirect target moved).
  const ok = await revalidateSite({ slug: site.slug, hostnames: site.domains.map((d) => d.hostname) }, { immediate: true });
  if (!ok) logger.warn('The renderer was not told about a new primary domain', 'domains', { websiteId });
}
