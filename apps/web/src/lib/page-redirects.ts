import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';

/**
 * SEO-44: a renamed page keeps what its old address earned. The editor records
 * the rename; the renderer redirects (308) from the old address once it is no
 * longer a page of the live release, so nothing changes until the next publish,
 * and a page later put back at the old address simply wins.
 */

export const REDIRECT_KEEP_MS = 365 * 86_400_000;

type Db = Pick<Prisma.TransactionClient, 'pageRedirect'>;

/**
 * Records that the page at `fromPath` now lives at `toPath`. Earlier redirects
 * to `fromPath` are pointed at `toPath` too, so there are no chains, and a
 * redirect from the new address (the page moving back) is dropped.
 */
export async function recordRename(db: Db, websiteId: string, fromPath: string, toPath: string, now = new Date()): Promise<void> {
  if (fromPath === toPath || fromPath === '/' || toPath === '/') return;
  const expiresAt = new Date(now.getTime() + REDIRECT_KEEP_MS);
  await db.pageRedirect.deleteMany({ where: { websiteId, fromPath: toPath } });
  await db.pageRedirect.updateMany({ where: { websiteId, toPath: fromPath }, data: { toPath, expiresAt } });
  await db.pageRedirect.upsert({
    where: { websiteId_fromPath: { websiteId, fromPath } },
    create: { websiteId, fromPath, toPath, expiresAt },
    update: { toPath, expiresAt },
  });
}

/** The site's unexpired redirects, as renderer slugs: { "about-me": "about" }. */
export async function redirectsFor(websiteId: string, now = new Date()): Promise<Record<string, string>> {
  const rows = await prisma.pageRedirect.findMany({
    where: { websiteId, expiresAt: { gt: now } },
    select: { fromPath: true, toPath: true },
    take: 500,
  });
  return Object.fromEntries(rows.map((r) => [r.fromPath.replace(/^\//, ''), r.toPath.replace(/^\//, '')]));
}
