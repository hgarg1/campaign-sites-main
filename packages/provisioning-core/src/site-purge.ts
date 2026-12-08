import type { Prisma } from '@campaignsites/database';
import { prisma } from '@campaignsites/database';
import { revalidateSite } from './renderer';

/**
 * SEO-43: telling the renderer to drop a site's cached copy must not be lost.
 * A purge that fails (the renderer was deploying, a timeout) is queued as a
 * `site.purge` ops job and retried by the hourly hygiene sweep, with backoff,
 * for a day. Until it lands the renderer may keep serving an old release, an
 * old title or a site that was taken down.
 */

export const PURGE_JOB = 'site.purge';
export const PURGE_MAX_ATTEMPTS = 8;

type PurgeTarget = { id: string; slug: string; hostnames?: string[] };
type PurgeInput = { slug: string; hostnames: string[] };

/** Minutes to wait after the given failed attempt: 5, 10, 20, … capped at 6 hours. */
export function purgeBackoffMs(attempt: number): number {
  return Math.min(5 * 60_000 * 2 ** Math.max(0, attempt - 1), 6 * 3600_000);
}

/** Purge now; on failure queue a retry. Returns whether the purge landed now. */
export async function purgeSite(
  site: PurgeTarget,
  opts: { revalidate?: typeof revalidateSite; now?: Date } = {},
): Promise<boolean> {
  const hostnames = site.hostnames ?? [];
  const ok = await (opts.revalidate ?? revalidateSite)({ slug: site.slug, hostnames }, { immediate: true });
  if (ok) return true;
  const now = opts.now ?? new Date();
  console.warn('[provisioning-core] Renderer cache purge failed; queued a retry', { websiteId: site.id });
  await prisma.opsJob
    .create({
      data: {
        kind: PURGE_JOB,
        subjectType: 'Website',
        subjectId: site.id,
        status: 'PENDING',
        input: { slug: site.slug, hostnames } satisfies PurgeInput as unknown as Prisma.InputJsonValue,
        result: { nextAt: new Date(now.getTime() + purgeBackoffMs(1)).toISOString() } as Prisma.InputJsonValue,
      },
    })
    .catch((error: unknown) => console.error('[provisioning-core] Could not queue a purge retry', error));
  return false;
}

/** The hygiene sweep: retry queued purges that are due. */
export async function retryPurges(
  opts: { now?: Date; limit?: number; revalidate?: typeof revalidateSite } = {},
): Promise<{ purged: number; pending: number; failed: number }> {
  const now = opts.now ?? new Date();
  const revalidate = opts.revalidate ?? revalidateSite;
  const jobs = await prisma.opsJob.findMany({
    where: { kind: PURGE_JOB, status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: opts.limit ?? 100,
    select: { id: true, input: true, result: true, attempt: true },
  });
  const out = { purged: 0, pending: 0, failed: 0 };
  for (const job of jobs) {
    const nextAt = Date.parse(String((job.result as { nextAt?: string } | null)?.nextAt ?? ''));
    if (Number.isFinite(nextAt) && nextAt > now.getTime()) {
      out.pending++;
      continue;
    }
    const input = job.input as PurgeInput | null;
    if (!input?.slug) {
      await prisma.opsJob.updateMany({ where: { id: job.id, status: 'PENDING' }, data: { status: 'FAILED', completedAt: now, error: 'No site to purge' } });
      out.failed++;
      continue;
    }
    const attempt = job.attempt + 1;
    if (await revalidate({ slug: input.slug, hostnames: input.hostnames ?? [] }, { immediate: true })) {
      await prisma.opsJob.updateMany({ where: { id: job.id, status: 'PENDING' }, data: { status: 'COMPLETED', completedAt: now, attempt } });
      out.purged++;
    } else if (attempt >= PURGE_MAX_ATTEMPTS) {
      await prisma.opsJob.updateMany({ where: { id: job.id, status: 'PENDING' }, data: { status: 'FAILED', completedAt: now, attempt, error: 'The renderer could not be reached' } });
      out.failed++;
    } else {
      await prisma.opsJob.updateMany({
        where: { id: job.id, status: 'PENDING' },
        data: { attempt, result: { nextAt: new Date(now.getTime() + purgeBackoffMs(attempt)).toISOString() } },
      });
      out.pending++;
    }
  }
  return out;
}
