/**
 * PW-309: the hourly hygiene sweep (`/api/cron/hygiene`, a Vercel Schedule).
 *
 * Every sweep is bounded per run (it takes at most `limit` items and leaves
 * the rest for the next hour) and idempotent (it only touches rows that are
 * still in the state it looked for, so two overlapping runs do no harm). One
 * sweep failing does not stop the others. The counts go to ServerLog
 * (source `hygiene`).
 */

import { sweepAdditions } from '@/lib/addition-approval';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { retryUnstartedEvents } from '@/lib/domain-events';
import { recheckDomains } from '@/lib/domains/verification';
import { detailsOf, finishRemoval, moveDomain, type DnsRecord } from '@/lib/domains/site-domains';
import { RETIRED_HOLD_MS } from '@/lib/domains/serving';
import { preflight, type DnsLookup } from '@/lib/domains/dns-preflight';
import { parseHostname } from '@/lib/domains/hostnames';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { runHasEnded } from '@/lib/build-runs';
import { STORED_FILE_PREFIX } from '@/lib/private-file-store';
import { retryIntakes } from '@/lib/intake-processing';
import { checkUnchecked } from '@/lib/integration-health';
import { clearSettledPayloads } from '@/lib/contribution-sync';
import { nightlyRollups } from '@/lib/usage';
import { checkPushReceipts } from '@/lib/push';
import { retryPurges } from '@campaignsites/provisioning-core';
import { askForIdentityReviews } from '@/lib/site-identity';
import { sweepBilling } from '@/lib/billing/lifecycle';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { buildTopics } from '@/lib/live-tracked';

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** A run whose stages have not moved for this long, and whose workflow has ended, is reaped. */
export const STUCK_RUN_MS = 3 * HOUR;
/** A run-slot reservation older than this never started (admission reclaims it after 5 minutes too). */
export const STUCK_RESERVATION_MS = 30 * 60_000;
/** Event jobs (org.cascade, org.inherited) that have been running this long, with their run ended. */
export const STUCK_EVENT_JOB_MS = 6 * HOUR;
/** A REMOVING domain is retried by the sweep once the request that removed it is long done. */
export const REMOVAL_RETRY_AFTER_MS = 10 * 60_000;
/** Cleanup reminders: the first after a few days, then weekly, until `remindUntil`. */
export const CLEANUP_FIRST_REMINDER_MS = 3 * DAY;
export const CLEANUP_REMINDER_EVERY_MS = 7 * DAY;
/** Files are stored with the record that references them; an unreferenced one this old is an orphan. */
export const ORPHAN_FILE_AFTER_MS = DAY;
/** Never-published releases kept per site regardless of age. */
export const KEEP_UNPUBLISHED_PER_SITE = 3;

export function retentionDays(env: string | undefined, fallback: number): number {
  const n = Number(env);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}
/** Prompts and responses in LLMLog are blanked after this many days; the row and its numbers stay. */
export const llmLogRetentionDays = () => retentionDays(process.env.LLM_LOG_RETENTION_DAYS, 30);
/** Never-published releases (draft previews) are deleted after this many days. */
export const previewRetentionDays = () => retentionDays(process.env.PREVIEW_RETENTION_DAYS, 30);

const RESERVATION_PREFIX = 'pending:';
const UNFINISHED = ['PENDING', 'IN_PROGRESS'] as const;

// ─── Stuck runs ──────────────────────────────────────────────────────────────

export interface ReapSummary {
  runs: number;
  stages: number;
  slotsFreed: number;
  reservations: number;
  eventJobs: number;
}

/**
 * PUSH-7: runs the sweep closed: each site's build panel, its org's website list, and the
 * platform's websites and jobs pages. Not awaited: the cron's `waitUntil` keeps it alive.
 */
async function publishBuilds(websiteIds: Set<string>): Promise<void> {
  if (!websiteIds.size) return;
  let sites: { id: string; organizationId: string }[] = [];
  try {
    sites = (await prisma.website.findMany({ where: { id: { in: [...websiteIds] } }, select: { id: true, organizationId: true } })) ?? [];
  } catch {
    // Published without the org's list: it catches up on its poll.
  }
  const org = new Map(sites.map((s) => [s.id, s.organizationId]));
  publishSoon(...[...websiteIds].flatMap((id) => [...buildTopics(id, org.get(id)), topics.site(id).releases]));
}

async function freeSlot(websiteId: string, activeRunId: string): Promise<boolean> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { liveReleaseId: true } });
  const freed = await prisma.website.updateMany({
    where: { id: websiteId, activeRunId },
    data: { activeRunId: null, status: site?.liveReleaseId ? 'PUBLISHED' : 'DRAFT' },
  });
  return freed.count === 1;
}

/**
 * Runs that died without finishing: a workflow that crashed or was cancelled
 * outside the app leaves its stages IN_PROGRESS and the site's run slot taken,
 * so the site shows "building" forever. A run whose workflow cannot be read
 * is left alone.
 */
export async function reapStuckRuns(opts: { now?: Date; limit?: number; hasEnded?: (runId: string) => Promise<boolean> } = {}): Promise<ReapSummary> {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 50;
  const hasEnded = opts.hasEnded ?? runHasEnded;
  const summary: ReapSummary = { runs: 0, stages: 0, slotsFreed: 0, reservations: 0, eventJobs: 0 };
  const cutoff = new Date(now.getTime() - STUCK_RUN_MS);

  const stale = await prisma.buildJob.findMany({
    where: { status: { in: [...UNFINISHED] }, createdAt: { lt: cutoff }, OR: [{ startedAt: null }, { startedAt: { lt: cutoff } }] },
    select: { websiteId: true, runId: true },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  const runs = new Map<string, { websiteId: string; runId: string | null }>();
  for (const s of stale) runs.set(`${s.websiteId}|${s.runId ?? ''}`, s);
  const touched = new Set<string>();

  for (const { websiteId, runId } of runs.values()) {
    if (runId && !runId.startsWith(RESERVATION_PREFIX) && !(await hasEnded(runId))) continue;
    const reaped = await prisma.buildJob.updateMany({
      where: { websiteId, runId, status: { in: [...UNFINISHED] }, createdAt: { lt: cutoff } },
      data: { status: 'FAILED', error: 'The run ended without finishing (hygiene sweep)', completedAt: now },
    });
    if (!reaped.count) continue;
    touched.add(websiteId);
    summary.runs += 1;
    summary.stages += reaped.count;
    if (runId) {
      await prisma.releaseApproval.updateMany({ where: { websiteId, runId, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: now } });
      if (await freeSlot(websiteId, runId)) summary.slotsFreed += 1;
    }
  }

  // A reservation that never became a run (the request died between reserving and starting).
  const reserved = await prisma.website.findMany({
    where: { activeRunId: { startsWith: RESERVATION_PREFIX } },
    select: { id: true, activeRunId: true },
    take: limit,
  });
  for (const site of reserved) {
    const at = Number(site.activeRunId!.slice(RESERVATION_PREFIX.length).split(':')[0]);
    if (Number.isFinite(at) && now.getTime() - at > STUCK_RESERVATION_MS && (await freeSlot(site.id, site.activeRunId!))) {
      summary.reservations += 1;
      touched.add(site.id);
    }
  }
  await publishBuilds(touched);

  // Domain event jobs (PW-301) whose workflow ended mid-way.
  const eventJobs = await prisma.opsJob.findMany({
    where: { kind: { in: ['org.cascade', 'org.inherited'] }, status: 'IN_PROGRESS', startedAt: { lt: new Date(now.getTime() - STUCK_EVENT_JOB_MS) } },
    select: { id: true, runId: true },
    take: limit,
  });
  for (const job of eventJobs) {
    if (job.runId && !(await hasEnded(job.runId))) continue;
    const r = await prisma.opsJob.updateMany({
      where: { id: job.id, status: 'IN_PROGRESS' },
      data: { status: 'FAILED', error: 'The run ended without finishing (hygiene sweep)', completedAt: now },
    });
    summary.eventJobs += r.count;
  }
  return summary;
}

// ─── LLM logs ────────────────────────────────────────────────────────────────

/** Blanks prompts and responses past retention. Costs, tokens and timings stay for reporting. */
export async function redactLlmLogs(opts: { now?: Date; limit?: number; days?: number } = {}): Promise<{ redacted: number }> {
  const now = opts.now ?? new Date();
  const days = opts.days ?? llmLogRetentionDays();
  const due = await prisma.lLMLog.findMany({
    where: { redactedAt: null, createdAt: { lt: new Date(now.getTime() - days * DAY) } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: opts.limit ?? 500,
  });
  if (!due.length) return { redacted: 0 };
  const r = await prisma.lLMLog.updateMany({
    where: { id: { in: due.map((d) => d.id) }, redactedAt: null },
    data: { prompt: '', response: '', redactedAt: now },
  });
  return { redacted: r.count };
}

// ─── Orphaned files ──────────────────────────────────────────────────────────

/**
 * Private uploads that nothing references any more (their intake or
 * application was deleted). Only ids are compared; no file data is read.
 */
export async function deleteOrphanedFiles(opts: { now?: Date; limit?: number } = {}): Promise<{ deleted: number }> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - ORPHAN_FILE_AFTER_MS);
  const deleted = await prisma.$executeRaw(Prisma.sql`
    DELETE FROM "stored_files" WHERE "id" IN (
      SELECT f."id" FROM "stored_files" f
      WHERE f."createdAt" < ${cutoff}
        AND NOT EXISTS (
          SELECT 1 FROM "get_started_intakes" i
          WHERE i."campaignBriefFilePath" = ${STORED_FILE_PREFIX} || f."id"
             OR i."brandLogoFilePath" = ${STORED_FILE_PREFIX} || f."id"
             OR i."complianceFilePath" = ${STORED_FILE_PREFIX} || f."id")
        AND NOT EXISTS (
          SELECT 1 FROM "job_applications" a
          WHERE a."resumeFilePath" = ${STORED_FILE_PREFIX} || f."id"
             OR a."cvFilePath" = ${STORED_FILE_PREFIX} || f."id")
      ORDER BY f."createdAt"
      LIMIT ${opts.limit ?? 200}
    )`);
  return { deleted };
}

// ─── Stale previews ──────────────────────────────────────────────────────────

/**
 * Releases that were built but never went live (draft previews). Kept: anything
 * ever published (rollback targets and the record, PW-308/D6), the live
 * release, anything with an approval request, and each site's newest few.
 */
export async function deleteStalePreviews(opts: { now?: Date; limit?: number; days?: number } = {}): Promise<{ deleted: number }> {
  const now = opts.now ?? new Date();
  const days = opts.days ?? previewRetentionDays();
  const candidates = await prisma.siteRelease.findMany({
    where: {
      status: { in: ['READY', 'REJECTED'] },
      publishedAt: null,
      liveFor: null,
      approval: null,
      createdAt: { lt: new Date(now.getTime() - days * DAY) },
    },
    select: { id: true, websiteId: true },
    orderBy: { createdAt: 'asc' },
    take: opts.limit ?? 100,
  });
  const keep = new Set<string>();
  for (const websiteId of new Set(candidates.map((c) => c.websiteId))) {
    const newest = await prisma.siteRelease.findMany({
      where: { websiteId, publishedAt: null },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
      take: KEEP_UNPUBLISHED_PER_SITE,
    });
    for (const n of newest) keep.add(n.id);
  }
  const ids = candidates.filter((c) => !keep.has(c.id)).map((c) => c.id);
  if (!ids.length) return { deleted: 0 };
  const r = await prisma.siteRelease.deleteMany({
    where: { id: { in: ids }, publishedAt: null, status: { in: ['READY', 'REJECTED'] }, liveFor: null, approval: null },
  });
  // PUSH-7: those sites' release histories. Not awaited: the cron's `waitUntil` keeps it alive.
  if (r.count) {
    const sites = new Set(candidates.filter((c) => ids.includes(c.id)).map((c) => c.websiteId));
    publishSoon(...[...sites].map((id) => topics.site(id).releases));
  }
  return { deleted: r.count };
}

// ─── Domains ─────────────────────────────────────────────────────────────────

/** Domains left REMOVING because Vercel could not be reached at the time. */
export async function finishRemovals(opts: { now?: Date; limit?: number; finish?: (id: string) => Promise<boolean> } = {}): Promise<{ finished: number; pending: number }> {
  const now = opts.now ?? new Date();
  const finish = opts.finish ?? ((id: string) => finishRemoval(id));
  const rows = await prisma.siteDomain.findMany({
    where: { status: 'REMOVING', updatedAt: { lt: new Date(now.getTime() - REMOVAL_RETRY_AFTER_MS) } },
    select: { id: true },
    take: opts.limit ?? 20,
  });
  let finished = 0;
  for (const r of rows) if (await finish(r.id)) finished += 1;
  return { finished, pending: rows.length - finished };
}

/**
 * SEO-45: domains whose 180-day hold has ended are detached like any removal
 * (REMOVING, then finishRemoval; the records reminder starts then). When
 * Vercel cannot be reached the domain stays REMOVING for finishRemovals.
 */
export async function endDomainHolds(
  opts: { now?: Date; limit?: number; finish?: (id: string) => Promise<boolean> } = {},
): Promise<{ ended: number; pending: number }> {
  const now = opts.now ?? new Date();
  const finish = opts.finish ?? ((id: string) => finishRemoval(id));
  const rows = await prisma.siteDomain.findMany({
    where: { status: 'RETIRED', retiredAt: { lte: new Date(now.getTime() - RETIRED_HOLD_MS) } },
    select: { id: true },
    take: opts.limit ?? 20,
  });
  let ended = 0;
  let pending = 0;
  for (const r of rows) {
    if (!(await moveDomain(r.id, 'REMOVING', 'Hold ended after 180 days'))) continue;
    if (await finish(r.id)) ended += 1;
    else pending += 1;
  }
  return { ended, pending };
}

interface CleanupInput {
  hostname: string;
  organizationId: string | null;
  records: DnsRecord[];
  remindUntil: string;
}

/**
 * After a domain is removed, its records may still point at our (shared)
 * hosting IPs, which would let someone else claim the name. Each `domain.cleanup`
 * job checks DNS when a reminder is due: records gone closes the job; still
 * there reminds the org's admins (weekly) until `remindUntil`.
 */
export async function remindDomainCleanups(
  opts: { now?: Date; limit?: number; dns?: DnsLookup } = {},
): Promise<{ checked: number; reminded: number; cleaned: number; expired: number }> {
  const now = opts.now ?? new Date();
  const out = { checked: 0, reminded: 0, cleaned: 0, expired: 0 };
  const jobs = await prisma.opsJob.findMany({
    where: { kind: 'domain.cleanup', status: 'PENDING', createdAt: { lt: new Date(now.getTime() - CLEANUP_FIRST_REMINDER_MS) } },
    select: { id: true, subjectId: true, input: true, result: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
    take: opts.limit ?? 20,
  });
  const close = (id: string, outcome: string) =>
    prisma.opsJob.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'COMPLETED', completedAt: now, result: { outcome } } });

  for (const job of jobs) {
    const input = job.input as unknown as CleanupInput | null;
    const last = (job.result as { lastRemindedAt?: string } | null)?.lastRemindedAt;
    if (!input?.hostname || !input.records?.length || new Date(input.remindUntil).getTime() <= now.getTime()) {
      out.expired += (await close(job.id, 'expired')).count;
      continue;
    }
    if (last && now.getTime() - new Date(last).getTime() < CLEANUP_REMINDER_EVERY_MS) continue;

    const parsed = parseHostname(input.hostname);
    const routing = input.records.filter((r) => r.purpose === 'routing');
    if (!parsed.ok || !routing.length) {
      out.expired += (await close(job.id, 'expired')).count;
      continue;
    }
    out.checked += 1;
    let still: DnsRecord[];
    try {
      const check = await preflight({ apex: parsed.apex, records: routing }, opts.dns);
      // A record DNS could not answer for is not proof it was deleted.
      if (check.warnings.some((w) => w.code === 'lookup_failed') || check.records.some((r) => r.state === 'unknown')) continue;
      still = check.records.filter((r) => r.state === 'found').map(({ type, name, fqdn, value, purpose }) => ({ type, name, fqdn, value, purpose }));
    } catch {
      continue;
    }
    if (!still.length) {
      out.cleaned += (await close(job.id, 'cleaned')).count;
      continue;
    }
    if (input.organizationId) {
      const week = Math.floor((now.getTime() - job.createdAt.getTime()) / CLEANUP_REMINDER_EVERY_MS);
      await notifyOrgAdmins({
        type: 'WEBSITE_DOMAIN_PROBLEM',
        organizationId: input.organizationId,
        key: `domain-cleanup:${job.id}:${week}`,
        title: `Delete the old DNS records for ${input.hostname}`,
        body:
          `${input.hostname} was removed from your site, but its DNS still points at our hosting. ` +
          `Until these records are deleted, the name could be claimed by someone else: ` +
          still.map((r) => `${r.type} ${r.name} ${r.value}`).join('; ') +
          '. Your email records are not affected.',
        actionPath: `/tenant/${input.organizationId}/websites/${job.subjectId}/domains`,
        actionText: 'See the records',
        data: { hostname: input.hostname },
      });
      out.reminded += 1;
    }
    await prisma.opsJob.updateMany({ where: { id: job.id, status: 'PENDING' }, data: { result: { lastRemindedAt: now.toISOString() } } });
  }
  return out;
}

// ─── The sweep ───────────────────────────────────────────────────────────────

export type SweepName = 'additions' | 'intakes' | 'domainEvents' | 'domainRechecks' | 'domainRemovals' | 'domainHolds' | 'domainCleanups' | 'stuckRuns' | 'llmLogs' | 'orphanedFiles' | 'stalePreviews' | 'integrationHealth' | 'contributionPayloads' | 'usageRollups' | 'pushReceipts' | 'sitePurges' | 'identityReviews' | 'billing';

export const SWEEPS: Record<SweepName, (now: Date) => Promise<Record<string, number>>> = {
  // ADD-10: site additions' approval reminders and expiry, and fits whose run died.
  additions: (now) => sweepAdditions({ now }),
  intakes: (now) => retryIntakes({ now }),
  domainEvents: (now) => retryUnstartedEvents({ now, limit: 50 }) as Promise<Record<string, number>>,
  domainRechecks: (now) => recheckDomains({ now, limit: 50 }) as unknown as Promise<Record<string, number>>,
  domainRemovals: (now) => finishRemovals({ now }),
  domainHolds: (now) => endDomainHolds({ now }),
  domainCleanups: (now) => remindDomainCleanups({ now }),
  stuckRuns: (now) => reapStuckRuns({ now }) as unknown as Promise<Record<string, number>>,
  llmLogs: (now) => redactLlmLogs({ now }),
  orphanedFiles: (now) => deleteOrphanedFiles({ now }),
  stalePreviews: (now) => deleteStalePreviews({ now }),
  integrationHealth: (now) => checkUnchecked({ now }),
  contributionPayloads: (now) => clearSettledPayloads({ now }),
  usageRollups: (now) => nightlyRollups({ now }),
  pushReceipts: (now) => checkPushReceipts({ now }),
  // SEO-43: renderer purges that failed when they were made.
  sitePurges: (now) => retryPurges({ now }),
  // SEO-47: new live sites whose candidate nobody has confirmed yet.
  identityReviews: () => askForIdentityReviews(),
  // BILL-15/16/19: plan notices, payer links, closed orgs' subscriptions, missed renewals, CRM sync (B11).
  billing: (now) => sweepBilling(now),
};

export type HygieneReport = Record<SweepName, Record<string, number> | { error: string }> & { ms: number };

export async function runHygiene(opts: { now?: Date; sweeps?: Partial<typeof SWEEPS> } = {}): Promise<HygieneReport> {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const sweeps = { ...SWEEPS, ...opts.sweeps };
  const report = {} as HygieneReport;
  for (const name of Object.keys(sweeps) as SweepName[]) {
    try {
      report[name] = await sweeps[name](now);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('Hygiene sweep failed', 'hygiene', error, { sweep: name });
      report[name] = { error: message.slice(0, 300) };
    }
  }
  report.ms = Date.now() - started;
  const failed = (Object.keys(sweeps) as SweepName[]).filter((n) => 'error' in report[n]);
  try {
    await prisma.serverLog.create({
      data: {
        level: failed.length ? 'WARN' : 'INFO',
        message: failed.length ? `Hygiene sweep finished with ${failed.length} failed: ${failed.join(', ')}` : 'Hygiene sweep finished',
        source: 'hygiene',
        metadata: report as unknown as Prisma.InputJsonValue,
      },
    });
  } catch {
    // The response still carries the report.
  }
  return report;
}
