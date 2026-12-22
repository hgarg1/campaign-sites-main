import type { DomainStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { topics } from '@/lib/live-topics';
import { publishTracked } from '@/lib/live-tracked';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { recordDcEvent } from './domain-connect-flow';
import { detailsOf, moveDomain, type DnsRecord, type DomainDetails } from './site-domains';
import { ensurePrimary } from './serving';
import {
  getDomainConfig,
  getProjectDomain,
  recommended,
  verifyProjectDomain,
  vercelDomainsConfig,
  type Fetch,
  type VercelDomainsConfig,
} from './vercel-domains';

/**
 * PW-304: a domain becomes ACTIVE only through this check, never through a
 * Domain Connect redirect or a click: Vercel must report the DNS configured
 * and the domain verified, and the name must answer over HTTPS (TLS issued).
 *
 * - After connect or manual setup, a workflow (workflows/verify-domain.ts)
 *   checks on a backoff schedule for up to two days, then stops with a clear
 *   "still waiting for DNS" state; "Check again" starts it over.
 * - Every day, ACTIVE and MISCONFIGURED domains are checked again
 *   (recheckDomains, from the hourly hygiene sweep, PW-309). Two failed
 *   checks in a row make a domain MISCONFIGURED, and the org hears about it
 *   once per incident.
 */

/** What the last check found, stored in SiteDomain.verification.lastCheck. */
export interface DomainCheck {
  at: string;
  configured: boolean;
  verified: boolean;
  tls: boolean;
  /** Plain-language reasons the domain is not working yet. */
  problems: string[];
  /** Vercel now recommends different records than the ones the tenant set up. */
  recordsChanged: boolean;
  /** Vercel's rank-1 recommendation at the time of the check. */
  recommended: { ip: string | null; cname: string | null };
  /** Failed re-checks in a row (an ACTIVE domain goes MISCONFIGURED at 2). */
  failures?: number;
  /** When the verification workflow gave up waiting. */
  stoppedAt?: string;
}

export const ok = (c: Pick<DomainCheck, 'configured' | 'verified' | 'tls'>) => c.configured && c.verified && c.tls;

/** Does the name answer over HTTPS? Any HTTP answer means TLS works; a handshake failure throws. */
export async function probeTls(hostname: string, fetchFn: Fetch = fetch): Promise<boolean> {
  try {
    await fetchFn(`https://${hostname}/`, { method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return true;
  } catch {
    return false;
  }
}

type CheckRow = { id: string; hostname: string; verification: Prisma.JsonValue | null };

/** One check against Vercel and the name itself. Asks Vercel to verify when a TXT challenge is pending. */
export async function checkDomain(
  row: CheckRow,
  opts: { cfg: VercelDomainsConfig; fetchFn?: Fetch; tlsProbe?: (hostname: string) => Promise<boolean> },
): Promise<DomainCheck> {
  const { cfg, fetchFn } = opts;
  const details = detailsOf(row);
  const config = await getDomainConfig(cfg, row.hostname, fetchFn);
  let project = await getProjectDomain(cfg, row.hostname, fetchFn);
  if (!project.verified && project.verification?.length) {
    project = await verifyProjectDomain(cfg, row.hostname, fetchFn).catch(() => project);
  }
  const configured = !config.misconfigured;
  const verified = project.verified;
  const tls = configured && verified ? await (opts.tlsProbe ?? ((h) => probeTls(h, fetchFn)))(row.hostname) : false;

  const rec = recommended(config);
  const routing = (details?.records ?? []).filter((r) => r.purpose === 'routing');
  const recordsChanged = routing.some((r) => (r.type === 'A' && rec.ip && r.value !== rec.ip) || (r.type === 'CNAME' && rec.cname && r.value !== rec.cname));

  const problems: string[] = [];
  if (!configured) problems.push('The DNS records do not point at us yet.');
  if (!verified) problems.push('Ownership is not verified yet: add the TXT record for _vercel.');
  if (configured && verified && !tls) problems.push('The HTTPS certificate is not ready yet.');
  return { at: new Date().toISOString(), configured, verified, tls, problems, recordsChanged, recommended: rec };
}

function withCheck(details: DomainDetails, check: DomainCheck, extra: Partial<DomainDetails> = {}): Prisma.InputJsonValue {
  return { ...details, ...extra, lastCheck: check as unknown as Record<string, unknown> } as unknown as Prisma.InputJsonValue;
}

/** The records Vercel recommends now, in place of the routing records on file. */
function refreshRecords(details: DomainDetails, cfgRec: { ip: string | null; cname: string | null }): DnsRecord[] {
  return details.records.map((r) => {
    if (r.purpose !== 'routing') return r;
    if (r.type === 'A' && cfgRec.ip) return { ...r, value: cfgRec.ip };
    if (r.type === 'CNAME' && cfgRec.cname) return { ...r, value: cfgRec.cname };
    return r;
  });
}

// ─── The verification run ─────────────────────────────────────────────────────

/** Starts (or restarts) verification: the token lets a newer run supersede an older one. */
export async function beginVerification(domainId: string, token: string): Promise<boolean> {
  const row = await prisma.siteDomain.findUnique({ where: { id: domainId }, select: { status: true, verification: true } });
  const details = row && detailsOf(row);
  if (!row || !details) return false;
  const verification = { ...details, verifyToken: token } as unknown as Prisma.InputJsonValue;
  if (row.status === 'VERIFYING') {
    await prisma.siteDomain.update({ where: { id: domainId }, data: { verification } });
    return true;
  }
  if (row.status !== 'AWAITING_DNS' && row.status !== 'MISCONFIGURED') return false;
  return moveDomain(domainId, 'VERIFYING', 'Checking DNS', { verification });
}

export type VerificationStep = 'active' | 'waiting' | 'superseded';

/** One check of a run. Superseded when the domain moved on or a newer run took over. */
export async function verificationCheck(
  domainId: string,
  token: string,
  opts: { cfg?: VercelDomainsConfig | null; fetchFn?: Fetch; tlsProbe?: (hostname: string) => Promise<boolean> } = {},
): Promise<VerificationStep> {
  const row = await prisma.siteDomain.findUnique({
    where: { id: domainId },
    select: { id: true, hostname: true, status: true, connectMethod: true, verification: true, websiteId: true, website: { select: { organizationId: true, name: true } } },
  });
  const details = row && detailsOf(row);
  if (!row || !details || row.status !== 'VERIFYING' || details.verifyToken !== token) return 'superseded';
  const cfg = opts.cfg === undefined ? vercelDomainsConfig() : opts.cfg;
  if (!cfg) return 'waiting';

  let check: DomainCheck;
  try {
    check = await checkDomain(row, { cfg, fetchFn: opts.fetchFn, tlsProbe: opts.tlsProbe });
  } catch (error) {
    logger.warn('A domain check could not reach Vercel', 'domains', { hostname: row.hostname, error: error instanceof Error ? error.message : String(error) });
    return 'waiting';
  }
  if (!ok(check)) {
    const updated = await prisma.siteDomain.updateMany({ where: { id: domainId, status: 'VERIFYING' }, data: { lastCheckedAt: new Date(), verification: withCheck(details, check) } });
    // PUSH-7: the domains page shows what this check found.
    if (updated?.count) publishTracked(topics.site(row.websiteId).domains);
    return 'waiting';
  }
  const moved = await moveDomain(domainId, 'ACTIVE', 'Verified: DNS, ownership and HTTPS', {
    lastCheckedAt: new Date(),
    verification: withCheck(details, { ...check, failures: 0 }),
  });
  if (!moved) return 'superseded';
  await notifyDomain(row, 'live', check);
  if (row.connectMethod === 'DOMAIN_CONNECT') await recordDcEvent(details.connect?.providerId ?? null, 'verified', row);
  return 'active';
}

/** The run gave up: back to AWAITING_DNS, saying so. */
export async function stopVerification(domainId: string, token: string): Promise<boolean> {
  const row = await prisma.siteDomain.findUnique({ where: { id: domainId }, select: { status: true, verification: true } });
  const details = row && detailsOf(row);
  if (!row || !details || row.status !== 'VERIFYING' || details.verifyToken !== token) return false;
  const last = (details.lastCheck ?? {}) as unknown as DomainCheck;
  return moveDomain(domainId, 'AWAITING_DNS', 'Stopped waiting for DNS', {
    verification: withCheck(details, { ...last, at: last.at ?? new Date().toISOString(), problems: last.problems ?? ['The DNS records do not point at us yet.'], stoppedAt: new Date().toISOString() }),
  });
}

// ─── The daily re-check ───────────────────────────────────────────────────────

/** Each domain is re-checked this often; one that just failed is checked again after RETRY_MS. */
export const RECHECK_MS = 20 * 3600_000;
export const RETRY_MS = 50 * 60_000;
/** Failed re-checks in a row before a live domain counts as broken. */
export const FAILURES_TO_MISCONFIGURE = 2;

export interface RecheckSummary {
  checked: number;
  misconfigured: number;
  restored: number;
  recordsChanged: number;
  errors: number;
}

/**
 * Re-checks ACTIVE and MISCONFIGURED domains that are due: bounded per run,
 * safe to run twice (a domain checked moments ago is not due).
 */
export async function recheckDomains(
  opts: { now?: Date; limit?: number; cfg?: VercelDomainsConfig | null; fetchFn?: Fetch; tlsProbe?: (hostname: string) => Promise<boolean> } = {},
): Promise<RecheckSummary> {
  const now = opts.now ?? new Date();
  const summary: RecheckSummary = { checked: 0, misconfigured: 0, restored: 0, recordsChanged: 0, errors: 0 };
  const cfg = opts.cfg === undefined ? vercelDomainsConfig() : opts.cfg;
  if (!cfg) return summary;

  const candidates = await prisma.siteDomain.findMany({
    where: {
      status: { in: ['ACTIVE', 'MISCONFIGURED'] },
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(now.getTime() - RETRY_MS) } }],
    },
    orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
    take: (opts.limit ?? 100) * 3,
    select: { id: true, hostname: true, status: true, verification: true, lastCheckedAt: true, websiteId: true, website: { select: { organizationId: true, name: true } } },
  });
  const due = candidates
    .filter((d) => {
      const failures = ((detailsOf(d)?.lastCheck as unknown as DomainCheck | undefined)?.failures ?? 0) > 0;
      return !d.lastCheckedAt || failures || d.lastCheckedAt.getTime() < now.getTime() - RECHECK_MS;
    })
    .slice(0, opts.limit ?? 100);

  for (const row of due) {
    const details = detailsOf(row);
    if (!details) continue;
    let check: DomainCheck;
    try {
      check = await checkDomain(row, { cfg, fetchFn: opts.fetchFn, tlsProbe: opts.tlsProbe });
    } catch (error) {
      summary.errors++;
      logger.warn('A domain re-check could not reach Vercel', 'domains', { hostname: row.hostname, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    summary.checked++;
    const previous = (details.lastCheck as unknown as DomainCheck | undefined)?.failures ?? 0;
    const failures = ok(check) ? 0 : previous + 1;
    const checked = { ...check, failures };
    // New recommendations replace the records shown; the old ones usually keep working, so a
    // working domain stays live and the org is asked to Reconnect (or update its records).
    const records = check.recordsChanged ? refreshRecords(details, check.recommended) : details.records;
    const verification = withCheck(details, checked, { records });

    if (row.status === 'ACTIVE' && failures >= FAILURES_TO_MISCONFIGURE) {
      if (await moveDomain(row.id, 'MISCONFIGURED', check.problems.join(' ') || 'Check failed', { lastCheckedAt: now, verification })) {
        summary.misconfigured++;
        await notifyDomain(row, 'problem', check, now);
      }
      continue;
    }
    if (row.status === 'MISCONFIGURED' && ok(check)) {
      if (await moveDomain(row.id, 'ACTIVE', 'Working again', { lastCheckedAt: now, verification })) {
        summary.restored++;
        await notifyDomain(row, 'live', check);
      }
      continue;
    }
    // SEO-45: a primary that has failed for 14 days stops serving; another domain takes over.
    if (row.status === 'MISCONFIGURED') await ensurePrimary(row.websiteId, now);
    const updated = await prisma.siteDomain.updateMany({ where: { id: row.id, status: row.status as DomainStatus }, data: { lastCheckedAt: now, verification } });
    // PUSH-7: the domains page shows when it was last checked and what was found.
    if (updated?.count) publishTracked(topics.site(row.websiteId).domains);
    if (row.status === 'ACTIVE' && ok(check) && check.recordsChanged) {
      summary.recordsChanged++;
      await notifyDomain(row, 'records', check);
    }
  }
  return summary;
}

// ─── Notices ──────────────────────────────────────────────────────────────────

type NoticeRow = { id: string; hostname: string; websiteId: string; verification: Prisma.JsonValue | null; website: { organizationId: string; name: string } };

/**
 * Once per incident: "live" once per activation, "problem" once per move into
 * MISCONFIGURED, "records" once per new set of recommended records.
 */
async function notifyDomain(row: NoticeRow, kind: 'live' | 'problem' | 'records', check: DomainCheck, at: Date = new Date()): Promise<void> {
  const site = row.website.name;
  const path = `/tenant/${row.website.organizationId}/websites/${row.websiteId}/domains`;
  const details = detailsOf(row);
  const notice =
    kind === 'live'
      ? { type: 'WEBSITE_DOMAIN_LIVE' as const, key: `domain-live:${row.id}:${check.at}`, title: `${row.hostname} is live`, body: `${site} is now live at https://${row.hostname}.`, actionText: 'View domains' }
      : kind === 'problem'
        ? {
            type: 'WEBSITE_DOMAIN_PROBLEM' as const,
            key: `domain-problem:${row.id}:${at.toISOString()}`,
            title: `${row.hostname} stopped working`,
            body: `${site} is not reachable at ${row.hostname}. ${check.problems.join(' ')} Reconnect the domain, or check its DNS records.`,
            actionText: 'Fix the domain',
          }
        : {
            type: 'WEBSITE_DOMAIN_PROBLEM' as const,
            key: `domain-records:${row.id}:${(details?.records ?? []).map((r) => r.value).join(',')}`,
            title: `Update the DNS records for ${row.hostname}`,
            body: `Our hosting provider now recommends different DNS records for ${row.hostname}. The site still works, but reconnect the domain soon so it keeps working.`,
            actionText: 'Reconnect',
          };
  try {
    await notifyOrgAdmins({ ...notice, organizationId: row.website.organizationId, actionPath: path, data: { domainId: row.id, hostname: row.hostname, websiteId: row.websiteId } });
  } catch (error) {
    logger.warn('Could not send a domain notice', 'domains', { hostname: row.hostname, error: error instanceof Error ? error.message : String(error) });
  }
}
