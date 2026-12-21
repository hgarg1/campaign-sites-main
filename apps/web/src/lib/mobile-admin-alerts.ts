/**
 * MOB-30: what the admin workspace's Alerts tab shows. The web's own figures
 * (lib/site-monitor: monitoringHealth and monitoringAlerts, which its
 * Monitoring page shows), reshaped for the app, and failed builds: a
 * website whose build run failed within the last 3 days and hasn't been
 * started again since, for an admin who may see builds (the web's jobs
 * claim). Section editor actions (EDITOR jobs) aren't builds.
 */
import type { MobileAdminAlert, MobileAdminAlerts } from '@campaignsites/api-types';
import { STAGE_WORDS } from './run-words';
import { prisma } from './database';
import { monitoringAlerts, monitoringHealth } from './site-monitor';

export const BUILD_WINDOW_MS = 3 * 86_400_000;
const MAX_BUILDS = 20;
const MAX_DETAIL = 280;

const KIND: Record<string, MobileAdminAlert['kind']> = {
  SITE: 'site',
  DONATE_LINK: 'donate_link',
  CONTRIBUTION_SYNC: 'contribution_sync',
};

/** Long errors are cut at a word, with an ellipsis. */
export function clip(text: string, max = MAX_DETAIL): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A detail as a sentence: a capital first, and a full stop unless it ends in one. Empty stays empty. */
export function sentence(text: string): string {
  const s = text.trim();
  if (!s) return '';
  const capital = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`;
}

/** The message without its subject's "Name: " in front (the subject is the alert's title). */
function detailOf(message: string, subject: string): string {
  return message.startsWith(`${subject}: `) ? message.slice(subject.length + 2) : message;
}

/**
 * Websites whose build failed within the window, newest first, unless a run
 * was started for them since. A run makes its five stage rows at once (lib/
 * build-admission), BUILDER first, so a later run is a BUILDER row made
 * after the failed one; the failed run's own later stages are not.
 */
export async function failedBuilds(now = new Date()): Promise<MobileAdminAlert[]> {
  const failed = await prisma.buildJob.findMany({
    where: { status: 'FAILED', stage: { not: 'EDITOR' }, createdAt: { gte: new Date(now.getTime() - BUILD_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' },
    distinct: ['websiteId'],
    take: MAX_BUILDS,
    select: { id: true, websiteId: true, stage: true, error: true, completedAt: true, createdAt: true, website: { select: { name: true, organizationId: true } } },
  });
  if (failed.length === 0) return [];
  // A website built again since (or building now) no longer needs anyone. Bounded by the window.
  const oldest = failed.reduce((a, f) => (f.createdAt < a ? f.createdAt : a), failed[0].createdAt);
  const runs = await prisma.buildJob.findMany({
    where: { websiteId: { in: failed.map((f) => f.websiteId) }, stage: 'BUILDER', createdAt: { gt: oldest } },
    select: { websiteId: true, createdAt: true },
  });
  const startedAgain = (f: (typeof failed)[number]) => runs.some((r) => r.websiteId === f.websiteId && r.createdAt > f.createdAt);
  return failed
    .filter((f) => !startedAgain(f))
    .map((f) => ({
      id: `build:${f.id}`,
      kind: 'build' as const,
      level: 'warning' as const,
      title: f.website.name,
      detail: clip(sentence(`Failed while ${STAGE_WORDS[f.stage] ?? 'building'}${f.error ? `: ${f.error}` : ''}`)),
      since: (f.completedAt ?? f.createdAt).toISOString(),
      websiteId: f.websiteId,
      organizationId: f.website.organizationId,
    }));
}

export async function mobileAdminAlerts(opts: { builds: boolean }, now = new Date()): Promise<MobileAdminAlerts> {
  const [services, open, builds] = await Promise.all([
    monitoringHealth(now),
    monitoringAlerts(),
    opts.builds ? failedBuilds(now) : Promise.resolve([]),
  ]);
  const alerts: MobileAdminAlert[] = [
    ...open.map((a) => {
      const meta = a.metadata as { websiteId?: string; organizationId?: string };
      return {
        id: a.id,
        kind: KIND[a.type] ?? 'site',
        level: a.level === 'CRITICAL' ? ('critical' as const) : ('warning' as const),
        title: a.subject,
        detail: clip(sentence(detailOf(a.message, a.subject))),
        since: a.triggeredAt,
        websiteId: meta.websiteId ?? null,
        organizationId: meta.organizationId ?? null,
      };
    }),
    ...builds,
  ];
  // The worst first, then the newest.
  alerts.sort((x, y) => (x.level === y.level ? y.since.localeCompare(x.since) : x.level === 'critical' ? -1 : 1));
  return {
    services: services.map((s) => ({ name: s.name, status: s.status, message: s.message ?? null, lastChecked: s.lastChecked })),
    alerts,
    builds: opts.builds,
    asOf: now.toISOString(),
  };
}
