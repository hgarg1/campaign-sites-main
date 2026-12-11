/**
 * MOB-33: Websites in the admin workspace. The list and one website, as the
 * web's admin shows them (its mode read live, not from the admin snapshot),
 * with its last build; the actions are the web's: rebuild through admission
 * (lib/admin-website-rebuild) and archive (lib/admin-website-archive),
 * audited with the channel and device.
 */
import type { JobStatus, SiteMode } from '@prisma/client';
import type { MobileAdminSiteMode, MobileAdminWebsiteDetail, MobileAdminWebsiteList } from '@campaignsites/api-types';
import { prisma } from './database';
import { logSystemAdminAction } from './audit-log';
import { archiveWebsite, type ArchiveResult } from './admin-website-archive';
import { rebuildWebsiteAsAdmin, type RebuildResult } from './admin-website-rebuild';
import { effectiveStatuses } from './org-cascade';
import { mobileChanges, type DenialAudit } from './mobile-admin';

export const PAGE_SIZE = 25;

/** Each stage of a run, in words staff use. */
const STAGE_WORDS: Record<string, string> = {
  BUILDER: 'writing the pages',
  AUDITOR_1: 'checking the content',
  CICD_BUILDER: 'building the release',
  AUDITOR_2: 'checking the preview',
  DEPLOYMENT: 'publishing',
};

const MODE: Record<SiteMode, MobileAdminSiteMode> = { NORMAL: 'normal', MAINTENANCE: 'maintenance', SUSPENDED: 'suspended', ARCHIVED: 'archived' };

/** Its address: the primary domain serving it, else the first one active. */
const ADDRESS = { where: { status: 'ACTIVE' as const }, orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }], take: 1, select: { hostname: true } };

export async function searchWebsites(query: string, page: number): Promise<MobileAdminWebsiteList> {
  const q = query.trim().slice(0, 100);
  const where = q
    ? {
        OR: [
          { name: { contains: q, mode: 'insensitive' as const } },
          { slug: { contains: q, mode: 'insensitive' as const } },
          { domains: { some: { hostname: { contains: q.toLowerCase() } } } },
        ],
      }
    : {};
  const [total, rows] = await Promise.all([
    prisma.website.count({ where }),
    prisma.website.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        slug: true,
        mode: true,
        liveReleaseId: true,
        activeRunId: true,
        organization: { select: { id: true, name: true } },
        domains: ADDRESS,
      },
    }),
  ]);
  return {
    websites: rows.map((w) => ({
      id: w.id,
      name: w.name,
      slug: w.slug,
      address: w.domains[0]?.hostname ?? null,
      organization: w.organization,
      mode: MODE[w.mode],
      live: w.liveReleaseId !== null,
      building: w.activeRunId !== null,
    })),
    total,
    page,
    pageSize: PAGE_SIZE,
  };
}

/**
 * A run's outcome from its stage rows: failed if one failed; cancelled if one
 * was (a cancel, or a dead run reclaimed, cancels the stages not yet done);
 * running while one is to do; else built.
 */
export function runOutcome(statuses: JobStatus[]): 'running' | 'failed' | 'built' | 'cancelled' {
  if (statuses.includes('FAILED')) return 'failed';
  if (statuses.includes('CANCELLED')) return 'cancelled';
  if (statuses.some((s) => s === 'PENDING' || s === 'IN_PROGRESS')) return 'running';
  return 'built';
}

/** Builds an admin may start from the app in REBUILD_WINDOW_MS: a phone in the wrong hands can't spend every campaign's quota. */
export const MAX_REBUILDS = 5;
export const REBUILD_WINDOW_MS = 10 * 60_000;

/** The builds this admin started in the window (on the web or the app). */
export function recentRebuilds(userId: string, now = new Date()): Promise<number> {
  return prisma.systemAdminAuditLog.count({
    where: { performedBy: userId, action: 'WEBSITE_REBUILD', performedAt: { gte: new Date(now.getTime() - REBUILD_WINDOW_MS) } },
  });
}

export async function websiteDetail(id: string): Promise<MobileAdminWebsiteDetail | null> {
  const site = await prisma.website.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      slug: true,
      mode: true,
      modeChangedAt: true,
      modeBeforeSuspension: true,
      liveReleaseId: true,
      activeRunId: true,
      publishedAt: true,
      archivedAt: true,
      createdAt: true,
      testSite: true,
      identityConfirmedAt: true,
      organization: { select: { id: true, name: true } },
      domains: ADDRESS,
    },
  });
  if (!site) return null;
  // The last run: its first stage row says when, its rows together how it went.
  const last = await prisma.buildJob.findFirst({
    where: { websiteId: site.id, stage: 'BUILDER', runId: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { runId: true, createdAt: true },
  });
  const [stages, orgStatus] = await Promise.all([
    last?.runId
      ? prisma.buildJob.findMany({ where: { runId: last.runId, stage: { not: 'EDITOR' } }, select: { stage: true, status: true, error: true, completedAt: true } })
      : Promise.resolve([]),
    effectiveStatuses([site.organization.id]),
  ]);
  const failedStage = stages.find((s) => s.status === 'FAILED') ?? null;
  const outcome = runOutcome(stages.map((s) => s.status));
  const finished = outcome === 'running' ? null : stages.reduce<Date | null>((a, s) => (s.completedAt && (!a || s.completedAt > a) ? s.completedAt : a), null);
  return {
    id: site.id,
    name: site.name,
    slug: site.slug,
    address: site.domains[0]?.hostname ?? null,
    organization: { ...site.organization, active: (orgStatus.get(site.organization.id) ?? 'ACTIVE') === 'ACTIVE' },
    mode: MODE[site.mode],
    modeSince: site.modeChangedAt?.toISOString() ?? null,
    suspendedWithOrganization: site.mode === 'SUSPENDED' && site.modeBeforeSuspension !== null,
    live: site.liveReleaseId !== null,
    building: site.activeRunId !== null,
    publishedAt: site.publishedAt?.toISOString() ?? null,
    archivedAt: site.archivedAt?.toISOString() ?? null,
    createdAt: site.createdAt.toISOString(),
    testSite: site.testSite,
    identityConfirmed: site.identityConfirmedAt !== null,
    lastBuild:
      last && stages.length
        ? {
            outcome,
            startedAt: last.createdAt.toISOString(),
            finishedAt: finished?.toISOString() ?? null,
            failedStage: failedStage ? (STAGE_WORDS[failedStage.stage] ?? 'building') : null,
          }
        : null,
  };
}

type Who = { userId: string; deviceId: string };
type Change = 'rebuild' | 'archive';
const DENIED: Record<Change, string> = { rebuild: 'WEBSITE_REBUILD_DENIED', archive: 'WEBSITE_ARCHIVE_DENIED' };

/** A refusal for want of the claim, audited on the website as the web's route does. */
export function websiteDenial(change: Change, websiteId: string): DenialAudit {
  return { action: DENIED[change], resourceType: 'Website', resourceId: websiteId, resourceName: `Website ${websiteId}` };
}

/** A refused step-up: a token used without its phone's owner shows up in the log. */
export async function auditArchiveStepUpRefused(who: Who, websiteId: string, justification: string): Promise<void> {
  await logSystemAdminAction({
    action: DENIED.archive,
    resourceType: 'Website',
    resourceId: websiteId,
    resourceName: `Website ${websiteId}`,
    performedBy: who.userId,
    justification,
    status: 'failure',
    errorMessage: 'Step-up required',
    changes: mobileChanges(who.deviceId),
  });
}

/** Something threw: recorded, the response staying generic. */
export async function auditWebsiteError(who: Who, change: Change, websiteId: string, justification: string, error: unknown): Promise<void> {
  await logSystemAdminAction({
    action: change === 'rebuild' ? 'WEBSITE_REBUILD_ERROR' : 'WEBSITE_ARCHIVE_ERROR',
    resourceType: 'Website',
    resourceId: websiteId,
    resourceName: `Website ${websiteId}`,
    performedBy: who.userId,
    justification,
    status: 'failure',
    errorMessage: error instanceof Error ? error.message : 'Unknown error',
    changes: mobileChanges(who.deviceId),
  }).catch(() => undefined);
}

/** Too many builds started: refused, and recorded. */
export async function auditRebuildRateLimited(who: Who, websiteId: string, justification: string): Promise<void> {
  await logSystemAdminAction({
    action: 'WEBSITE_REBUILD_REFUSED',
    resourceType: 'Website',
    resourceId: websiteId,
    resourceName: `Website ${websiteId}`,
    performedBy: who.userId,
    justification,
    status: 'failure',
    errorMessage: 'Too many builds started',
    changes: mobileChanges(who.deviceId, { reason: 'rate_limited' }),
  });
}

export function rebuildWebsiteFromApp(who: Who, websiteId: string, justification: string): Promise<RebuildResult> {
  return rebuildWebsiteAsAdmin({ websiteId, actorId: who.userId, justification, changes: mobileChanges(who.deviceId) });
}

export function archiveWebsiteFromApp(who: Who, websiteId: string, justification: string): Promise<ArchiveResult> {
  return archiveWebsite({ websiteId, actorId: who.userId, justification, changes: mobileChanges(who.deviceId) });
}
