/**
 * PW-402: each integration's credential health. Saving credentials starts a
 * check (a workflow step, so a slow provider never holds up the save); the
 * hourly hygiene sweep checks anything a start never reached. The result is
 * stored on the row (`healthStatus`, `healthMessage`, `lastHealthAt`) and
 * shown on the integrations pages. Credentials are opened only to call the
 * provider; neither they nor anything derived from them is logged or stored.
 */
import { start } from 'workflow/api';
import { aadFor, decryptConfig, IntegrationSecretsUnavailableError, orgAadFor } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { checkIntegration } from '@/lib/integration-checks';
import { integrationHealthRun } from '@/workflows/integration-health';
import { topics } from '@/lib/live-topics';
import { publishTracked } from '@/lib/live-tracked';

export type HealthTarget = { kind: 'website' | 'organization'; id: string };
export type HealthOutcome = { status: string; message: string } | { skipped: 'not_found' | 'inactive' | 'no_key' };

/** A save that changed credentials: the stored status no longer applies. */
export const HEALTH_RESET = { healthStatus: 'unchecked', healthMessage: null, lastHealthAt: null } as const;

async function load(target: HealthTarget) {
  if (target.kind === 'website') {
    const row = await prisma.integration.findUnique({ where: { id: target.id }, select: { provider: true, config: true, isActive: true, websiteId: true } });
    return row && { provider: row.provider, config: row.config, isActive: row.isActive, aad: aadFor(row.websiteId, row.provider), topic: topics.site(row.websiteId).integrations };
  }
  const row = await prisma.organizationIntegration.findUnique({ where: { id: target.id }, select: { provider: true, config: true, isActive: true, organizationId: true } });
  return row && { provider: row.provider, config: row.config, isActive: row.isActive, aad: orgAadFor(row.organizationId, row.provider), topic: topics.org(row.organizationId).integrations };
}

/** Stores the result, and tells the integrations page that shows it (PUSH-7; not awaited, a workflow step awaits publishesSettled()). */
async function store(target: HealthTarget, topic: string, status: string, message: string, now: Date): Promise<void> {
  const data = { healthStatus: status, healthMessage: message, lastHealthAt: now };
  const r =
    target.kind === 'website'
      ? await prisma.integration.updateMany({ where: { id: target.id }, data })
      : await prisma.organizationIntegration.updateMany({ where: { id: target.id }, data });
  if (r?.count) publishTracked(topic);
}

export async function recordHealth(target: HealthTarget, opts: { now?: Date } = {}): Promise<HealthOutcome> {
  const now = opts.now ?? new Date();
  const row = await load(target);
  if (!row) return { skipped: 'not_found' };
  if (!row.isActive) return { skipped: 'inactive' };
  let config: Record<string, string>;
  try {
    config = decryptConfig(row.config, row.aad);
  } catch (error) {
    if (error instanceof IntegrationSecretsUnavailableError) return { skipped: 'no_key' };
    const message = 'The saved credentials could not be read. Save them again.';
    await store(target, row.topic, 'failing', message, now);
    return { status: 'failing', message };
  }
  const result = await checkIntegration(row.provider, config);
  await store(target, row.topic, result.status, result.message, now);
  return { status: result.status, message: result.message };
}

/** Called after a save. Never throws: the hourly sweep checks what did not start. */
export async function startHealthCheck(target: HealthTarget): Promise<boolean> {
  try {
    await start(integrationHealthRun, [target]);
    return true;
  } catch (error) {
    logger.warn('Could not start an integration check', 'integrations', { kind: target.kind, id: target.id, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Active integrations still unchecked five minutes after their last save. */
export async function checkUnchecked(opts: { now?: Date; limit?: number } = {}): Promise<{ checked: number; failing: number }> {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 25;
  const where = { healthStatus: 'unchecked', isActive: true, updatedAt: { lt: new Date(now.getTime() - 5 * 60_000) } };
  const [sites, orgs] = await Promise.all([
    prisma.integration.findMany({ where, select: { id: true }, orderBy: { updatedAt: 'asc' }, take: limit }),
    prisma.organizationIntegration.findMany({ where, select: { id: true }, orderBy: { updatedAt: 'asc' }, take: limit }),
  ]);
  const targets: HealthTarget[] = [...sites.map((r) => ({ kind: 'website' as const, id: r.id })), ...orgs.map((r) => ({ kind: 'organization' as const, id: r.id }))].slice(0, limit);
  let checked = 0;
  let failing = 0;
  for (const t of targets) {
    try {
      const r = await recordHealth(t, { now });
      if ('status' in r) {
        checked += 1;
        if (r.status === 'failing') failing += 1;
      }
    } catch (error) {
      logger.warn('Integration check failed', 'integrations', { kind: t.kind, id: t.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { checked, failing };
}
