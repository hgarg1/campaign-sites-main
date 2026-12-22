import type { DomainStatus, Prisma } from '@prisma/client';
import { revalidateSite } from '@campaignsites/provisioning-core';
import { ensurePrimary, holdEndsAt, serves } from './serving';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { topics } from '@/lib/live-topics';
import { publishTracked } from '@/lib/live-tracked';
import { parseHostname } from './hostnames';
import { countCustomDomains, withinLimit } from '@/lib/billing/gates';
import type { BillingRefusal } from '@/lib/billing/entitlements';
import {
  addProjectDomain,
  getDomainConfig,
  getProjectDomain,
  recommended,
  removeProjectDomain,
  VercelApiError,
  vercelDomainsConfig,
  type Fetch,
  type ProjectDomain,
  type VercelDomainsConfig,
} from './vercel-domains';

/**
 * PW-303: a site's custom domains (docs/CUSTOM_DOMAINS_DESIGN.md §5).
 *
 * State machine (SiteDomain.status):
 *   PENDING       recorded, not yet attached to the renderer project
 *   AWAITING_DNS  attached; the records to add are known
 *   VERIFYING     records found or being checked (PW-304)
 *   ACTIVE        verified with TLS: the renderer serves it, and only then
 *   MISCONFIGURED a later check failed (PW-304)
 *   CONFLICT      in use by another Vercel project
 *   REMOVING      being detached; the row goes once Vercel lets go of it
 *   RETIRED       SEO-45: removed while serving; still attached, redirecting
 *                 to the site's main address for 180 days, then REMOVING
 * Every transition is recorded on the domain's `domain.lifecycle` OpsJob.
 */

export const TRANSITIONS: Record<DomainStatus, DomainStatus[]> = {
  PENDING: ['AWAITING_DNS', 'CONFLICT', 'REMOVING'],
  AWAITING_DNS: ['VERIFYING', 'CONFLICT', 'REMOVING'],
  VERIFYING: ['ACTIVE', 'AWAITING_DNS', 'CONFLICT', 'REMOVING'],
  ACTIVE: ['MISCONFIGURED', 'REMOVING', 'RETIRED'],
  MISCONFIGURED: ['VERIFYING', 'ACTIVE', 'AWAITING_DNS', 'REMOVING', 'RETIRED'],
  CONFLICT: ['PENDING', 'REMOVING'],
  REMOVING: [],
  // Released (or the hold ended), or connected again by the same site.
  RETIRED: ['REMOVING', 'AWAITING_DNS'],
};

export const canMove = (from: DomainStatus, to: DomainStatus) => TRANSITIONS[from].includes(to);

export interface DnsRecord {
  type: 'A' | 'CNAME' | 'TXT';
  /** Relative to the apex, as DNS providers ask for it: "@", "www", "vote", "_vercel". */
  name: string;
  fqdn: string;
  value: string;
  purpose: 'routing' | 'verification';
}

/** What SiteDomain.verification holds. */
export interface DomainDetails {
  apex: string;
  /** The part before the apex, or null for the apex. */
  host: string | null;
  /** Set on the half of an apex/www pair that redirects to the other. */
  redirectTo: string | null;
  records: DnsRecord[];
  conflict?: string;
  /** PW-304 writes its latest check here. */
  lastCheck?: Record<string, unknown>;
  /** PW-304: the verification run in charge; a newer run replaces it. */
  verifyToken?: string;
  /** PW-313: the Domain Connect provider last used to connect it. */
  connect?: { providerId: string; providerName: string; startedAt: string };
}

export function detailsOf(row: { verification: Prisma.JsonValue | null }): DomainDetails | null {
  const v = row.verification as unknown as DomainDetails | null;
  return v && typeof v === 'object' && typeof v.apex === 'string' ? v : null;
}

const GUIDANCE: Record<DomainStatus, string> = {
  PENDING: 'Not connected yet. Try again in a moment.',
  AWAITING_DNS: 'Add these records at your DNS provider. Leave your email (MX) records alone.',
  VERIFYING: 'Checking your DNS. This usually takes a few minutes, sometimes up to a day.',
  ACTIVE: 'Live.',
  MISCONFIGURED: 'Our checks can no longer find the records below. If visitors still reach the site here, it keeps working for 14 days, then stops. Put the records back before then.',
  CONFLICT: 'This domain is connected to another Vercel project.',
  REMOVING: 'Being removed.',
  RETIRED: 'Removed. Every page here redirects to the site\'s main address for now.',
};

export interface DomainView {
  id: string;
  hostname: string;
  status: DomainStatus;
  isPrimary: boolean;
  redirectTo: string | null;
  records: DnsRecord[];
  guidance: string;
  /** What the last check found missing (PW-304). */
  problems: string[];
  lastCheckedAt: string | null;
  activatedAt: string | null;
  /** SEO-45: for a RETIRED domain, when its redirect stops and it is detached. */
  holdEndsAt: string | null;
}

type Row = {
  id: string;
  hostname: string;
  status: DomainStatus;
  isPrimary: boolean;
  verification: Prisma.JsonValue | null;
  lastCheckedAt: Date | null;
  activatedAt: Date | null;
  retiredAt: Date | null;
};

export function domainView(row: Row): DomainView {
  const d = detailsOf(row);
  const holdEnd = row.status === 'RETIRED' && row.retiredAt ? holdEndsAt(row.retiredAt) : null;
  return {
    id: row.id,
    hostname: row.hostname,
    status: row.status,
    isPrimary: row.isPrimary,
    redirectTo: d?.redirectTo ?? null,
    records: d?.records ?? [],
    guidance:
      row.status === 'CONFLICT' && d?.conflict
        ? d.conflict
        : row.status === 'AWAITING_DNS' && d?.lastCheck?.stoppedAt
          ? 'Still waiting for DNS. We stopped checking automatically; once the records are in place, press Check again.'
          : holdEnd
            ? `Removed. Until ${holdEnd.toISOString().slice(0, 10)}, every page here redirects to the same page at the site's main address, so old links and search rankings carry over. Keep its DNS records until then. Release it now to use this domain somewhere else.`
            : GUIDANCE[row.status],
    problems: row.status === 'ACTIVE' ? [] : ((d?.lastCheck?.problems as string[] | undefined) ?? []),
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    activatedAt: row.activatedAt?.toISOString() ?? null,
    holdEndsAt: holdEnd?.toISOString() ?? null,
  };
}

const ROW = { id: true, hostname: true, status: true, isPrimary: true, verification: true, lastCheckedAt: true, activatedAt: true, retiredAt: true, misconfiguredAt: true, websiteId: true } as const;

export async function listDomains(websiteId: string): Promise<DomainView[]> {
  const rows = await prisma.siteDomain.findMany({ where: { websiteId }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], select: ROW });
  return rows.map(domainView);
}

/** Appends a transition to the domain's lifecycle job (one job per domain). */
async function recordTransition(domainId: string, from: DomainStatus, to: DomainStatus, note: string): Promise<void> {
  const entry = { from, to, at: new Date().toISOString(), note };
  const job = await prisma.opsJob.findFirst({ where: { kind: 'domain.lifecycle', subjectType: 'SiteDomain', subjectId: domainId }, select: { id: true, result: true } });
  const status = to === 'ACTIVE' ? 'COMPLETED' : 'IN_PROGRESS';
  if (!job) {
    await prisma.opsJob.create({
      data: { kind: 'domain.lifecycle', subjectType: 'SiteDomain', subjectId: domainId, status, startedAt: new Date(), result: { transitions: [entry] } },
    });
    return;
  }
  const transitions = (((job.result as { transitions?: unknown[] } | null)?.transitions ?? []) as unknown[]).slice(-49);
  await prisma.opsJob.update({
    where: { id: job.id },
    data: { status, result: { transitions: [...transitions, entry] } as Prisma.InputJsonValue, ...(status === 'COMPLETED' ? { completedAt: new Date() } : {}) },
  });
}

/** Drops the renderer's cache for a host, so serving starts or stops at once. */
async function purgeHost(websiteId: string, hostname: string): Promise<void> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { slug: true } });
  if (!site) return;
  const ok = await revalidateSite({ slug: site.slug, hostnames: [hostname] }, { immediate: true });
  if (!ok) logger.warn('The renderer was not told about a domain change', 'domains', { hostname });
}

/**
 * Moves a domain to `to` if the machine allows it from where it is now. The
 * update is conditional on the status it read, so two movers cannot both win.
 */
export async function moveDomain(
  domainId: string,
  to: DomainStatus,
  note: string,
  data: Omit<Prisma.SiteDomainUpdateManyMutationInput, 'status'> = {},
): Promise<boolean> {
  const row = await prisma.siteDomain.findUnique({ where: { id: domainId }, select: { status: true, hostname: true, websiteId: true } });
  if (!row || !canMove(row.status, to)) return false;
  const { count } = await prisma.siteDomain.updateMany({
    where: { id: domainId, status: row.status },
    data: {
      ...data,
      status: to,
      ...(to === 'ACTIVE' ? { activatedAt: new Date(), misconfiguredAt: null } : {}),
      // SEO-45: the 14 days a MISCONFIGURED domain keeps serving start now.
      ...(to === 'MISCONFIGURED' ? { misconfiguredAt: new Date() } : {}),
      // SEO-45: a retired domain is never the main address; its 180-day hold starts now.
      ...(to === 'RETIRED' ? { retiredAt: new Date(), isPrimary: false } : {}),
      ...(row.status === 'RETIRED' ? { retiredAt: null } : {}),
    },
  });
  if (!count) return false;
  // PUSH-7: the site's domains page. Not awaited (routes call this); a workflow step awaits publishesSettled().
  // PUSH-12: and the platform's websites list, which shows each site's working address and finds
  // a site by any of its hostnames.
  publishTracked(topics.site(row.websiteId).domains, topics.admin.websites);
  await recordTransition(domainId, row.status, to, note);
  if (row.status === 'ACTIVE' || to === 'ACTIVE' || to === 'RETIRED') await purgeHost(row.websiteId, row.hostname);
  // SEO-45: the first domain to go ACTIVE becomes primary; a removed primary hands over.
  if (row.status === 'ACTIVE' || to === 'ACTIVE' || to === 'REMOVING' || to === 'RETIRED') await ensurePrimary(row.websiteId);
  return true;
}

export type DomainResult<T> =
  | { ok: true; status: number; value: T }
  | { ok: false; status: number; error: string; billing?: BillingRefusal };

const fail = (status: number, error: string): DomainResult<never> => ({ ok: false, status, error });

const CONFLICT_GUIDANCE =
  'This domain is connected to another Vercel project, so we cannot attach it. If it is yours, remove it from that project and try again. If it is not, contact support.';

/** The records that point a name at the renderer, from Vercel's config for the project. */
async function routingRecords(cfg: VercelDomainsConfig, name: string, details: Omit<DomainDetails, 'records'>, fetchFn?: Fetch): Promise<DnsRecord[]> {
  const rec = recommended(await getDomainConfig(cfg, name, fetchFn));
  const label = name === details.apex ? '@' : name.slice(0, -details.apex.length - 1);
  if (label === '@') {
    if (!rec.ip) throw new Error('Vercel recommended no A record');
    return [{ type: 'A', name: '@', fqdn: name, value: rec.ip, purpose: 'routing' }];
  }
  if (!rec.cname) throw new Error('Vercel recommended no CNAME');
  return [{ type: 'CNAME', name: label, fqdn: name, value: rec.cname, purpose: 'routing' }];
}

function challengeRecords(apex: string, domain: ProjectDomain): DnsRecord[] {
  return (domain.verification ?? [])
    .filter((c) => c.type === 'TXT')
    .map((c) => ({ type: 'TXT' as const, name: c.domain === apex ? '@' : c.domain.slice(0, -apex.length - 1), fqdn: c.domain, value: c.value, purpose: 'verification' as const }));
}

/** Attaches one recorded name: PENDING (or CONFLICT, retried) to AWAITING_DNS or CONFLICT. */
async function attachRow(cfg: VercelDomainsConfig, id: string, fetchFn?: Fetch): Promise<DomainResult<null>> {
  const row = await prisma.siteDomain.findUniqueOrThrow({ where: { id }, select: ROW });
  const details = detailsOf(row);
  if (!details) return fail(500, 'The domain record is incomplete');
  if (row.status === 'CONFLICT') await moveDomain(id, 'PENDING', 'Retrying');
  else if (row.status === 'RETIRED') {
    // SEO-45: connected again during its hold. Still attached, records known: check DNS again.
    await moveDomain(id, 'AWAITING_DNS', 'Connected again during its hold');
    return { ok: true, status: 200, value: null };
  } else if (row.status !== 'PENDING') return { ok: true, status: 200, value: null };

  let domain: ProjectDomain;
  try {
    domain = await addProjectDomain(cfg, row.hostname, details.redirectTo, fetchFn);
  } catch (error) {
    if (error instanceof VercelApiError && error.status === 409) {
      // Ours already (a retry after a timeout), or another project's.
      const ours = await getProjectDomain(cfg, row.hostname, fetchFn).catch(() => null);
      if (!ours) {
        await moveDomain(id, 'CONFLICT', `Vercel: ${error.code ?? 'conflict'}`, { verification: { ...details, conflict: CONFLICT_GUIDANCE } as unknown as Prisma.InputJsonValue });
        return fail(409, CONFLICT_GUIDANCE);
      }
      domain = ours;
    } else {
      logger.error('Could not attach a domain', 'domains', error, { hostname: row.hostname });
      return fail(502, 'We could not reach our hosting provider. Try again in a moment.');
    }
  }

  try {
    const records = [...(await routingRecords(cfg, row.hostname, details, fetchFn)), ...challengeRecords(details.apex, domain)];
    const { conflict: _resolved, ...rest } = details;
    await moveDomain(id, 'AWAITING_DNS', 'Attached to the renderer project', {
      verification: { ...rest, records } as unknown as Prisma.InputJsonValue,
    });
    return { ok: true, status: 200, value: null };
  } catch (error) {
    logger.error('Could not read the records for a domain', 'domains', error, { hostname: row.hostname });
    return fail(502, 'We attached the domain but could not read its records. Try again in a moment.');
  }
}

/**
 * Connects a domain the tenant typed to a site. An apex comes with its www,
 * one redirecting to the other. Safe to repeat: names the site already has
 * are resumed, not duplicated. A name another site has is refused.
 */
export async function attachDomain(
  website: { id: string; organizationId: string },
  input: string,
  opts: { cfg?: VercelDomainsConfig | null; fetchFn?: Fetch } = {},
): Promise<DomainResult<DomainView[]>> {
  const cfg = opts.cfg === undefined ? vercelDomainsConfig() : opts.cfg;
  if (!cfg) return fail(503, 'Custom domains are not set up on this server yet.');

  const parsed = parseHostname(input);
  if (!parsed.ok) return fail(400, parsed.error);

  const www = `www.${parsed.apex}`;
  const names = parsed.withWww
    ? parsed.primary === 'www'
      ? [{ hostname: www, redirectTo: null }, { hostname: parsed.apex, redirectTo: www }]
      : [{ hostname: parsed.apex, redirectTo: null }, { hostname: www, redirectTo: parsed.apex }]
    : [{ hostname: parsed.hostname, redirectTo: null }];

  const existing = await prisma.siteDomain.findMany({
    where: { hostname: { in: names.map((n) => n.hostname) } },
    select: { id: true, hostname: true, websiteId: true, status: true },
  });
  if (existing.some((e) => e.websiteId !== website.id)) {
    return fail(409, 'That domain is already connected to another site.');
  }

  const hasPrimary = await prisma.siteDomain.count({ where: { websiteId: website.id, isPrimary: true } });
  const fresh = names.map((n, i) => ({ n, i })).filter(({ n }) => !existing.some((e) => e.hostname === n.hostname));
  // SEO-45: a domain this site removed is RETIRED and no longer counts; connecting it again brings it back.
  const revived = names
    .map((n) => ({ n, row: existing.find((e) => e.hostname === n.hostname && e.status === 'RETIRED') }))
    .filter((r): r is { n: (typeof names)[number]; row: (typeof existing)[number] } => Boolean(r.row));
  // BILL-7: the plan's custom domains count main addresses; a www twin that redirects is the same domain.
  // A new name and a retired one brought back both add one; the move back happens under the same lock.
  const adding = [...fresh.map(({ n }) => n), ...revived.map(({ n }) => n)].filter((n) => n.redirectTo === null).length;
  let created: Map<string, string>;
  try {
    const gated = await withinLimit(
      website.organizationId,
      { limit: 'customDomains', used: countCustomDomains(website.organizationId), adding },
      async (tx) => {
        const made = new Map<string, string>();
        for (const { n, i } of fresh) {
          const label = n.hostname === parsed.apex ? null : n.hostname.slice(0, -parsed.apex.length - 1);
          const details: DomainDetails = { apex: parsed.apex, host: label, redirectTo: n.redirectTo, records: [] };
          const row = await tx.siteDomain.create({
            data: {
              websiteId: website.id,
              hostname: n.hostname,
              isPrimary: i === 0 && !hasPrimary,
              verification: details as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });
          made.set(n.hostname, row.id);
        }
        for (const { row } of revived) {
          await tx.siteDomain.updateMany({ where: { id: row.id, status: 'RETIRED' }, data: { status: 'AWAITING_DNS', retiredAt: null } });
        }
        return made;
      },
    );
    if (!gated.ok) return { ok: false, status: gated.status, error: gated.error, billing: gated };
    created = gated.value;
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return fail(409, 'That domain is already connected to another site.');
    throw error;
  }
  for (const id of created.values()) await recordTransition(id, 'PENDING', 'PENDING', 'Requested');
  for (const { row } of revived) await recordTransition(row.id, 'RETIRED', 'AWAITING_DNS', 'Connected again during its hold');
  const ids = names.map((n) => existing.find((e) => e.hostname === n.hostname)?.id ?? created.get(n.hostname)!);

  for (const id of ids) {
    const r = await attachRow(cfg, id, opts.fetchFn);
    if (!r.ok) return r;
  }
  return { ok: true, status: 201, value: await listDomains(website.id) };
}

/** Both halves of an apex/www pair go together; a subdomain goes alone. */
async function removalSet(websiteId: string, domainId: string) {
  const row = await prisma.siteDomain.findFirst({ where: { id: domainId, websiteId }, select: ROW });
  if (!row) return [];
  const d = detailsOf(row);
  if (!d || (d.host !== null && d.host !== 'www')) return [row];
  return prisma.siteDomain.findMany({ where: { websiteId, hostname: { in: [d.apex, `www.${d.apex}`] } }, select: ROW });
}

/**
 * Detaches the domain from the renderer project and forgets it. The tenant
 * is told which records to delete; reminders run for 30 days (PW-308, from
 * the `domain.cleanup` job). When Vercel cannot be reached the domain stays
 * REMOVING and the sweep finishes it (finishRemoval).
 *
 * SEO-45: with `hold`, a domain that serves is RETIRED instead: it stays
 * attached and redirects to the site's main address for 180 days, and its
 * records must stay. Only the site's own "Remove" asks for a hold; releasing
 * a RETIRED domain, deleting a site and the end of a hold do not.
 */
export async function removeDomain(
  website: { id: string },
  domainId: string,
  opts: { cfg?: VercelDomainsConfig | null; fetchFn?: Fetch; hold?: boolean } = {},
): Promise<DomainResult<{ removed: string[]; pending: string[]; held: string[]; holdEndsAt: string | null; recordsToDelete: DnsRecord[] }>> {
  const rows = await removalSet(website.id, domainId);
  if (!rows.length) return fail(404, 'Domain not found');
  const cfg = opts.cfg === undefined ? vercelDomainsConfig() : opts.cfg;

  const held: string[] = [];
  const detach: typeof rows = [];
  for (const row of rows) {
    if (opts.hold && (row.status === 'RETIRED' || (serves(row) && (await moveDomain(row.id, 'RETIRED', 'Removed by the site: held, redirecting'))))) {
      held.push(row.hostname);
      continue;
    }
    if (row.status !== 'REMOVING') await moveDomain(row.id, 'REMOVING', row.status === 'RETIRED' ? 'Released by the site' : 'Removed by the site');
    detach.push(row);
  }

  const removed: string[] = [];
  const pending: string[] = [];
  const recordsToDelete: DnsRecord[] = [];
  for (const row of detach) {
    const done = await finishRemoval(row.id, { cfg, fetchFn: opts.fetchFn });
    (done ? removed : pending).push(row.hostname);
    recordsToDelete.push(...(detailsOf(row)?.records ?? []));
  }
  const firstHeld = held.length ? await prisma.siteDomain.findFirst({ where: { websiteId: website.id, hostname: { in: held } }, select: { retiredAt: true } }) : null;
  return {
    ok: true,
    status: pending.length ? 202 : 200,
    value: { removed, pending, held, holdEndsAt: firstHeld?.retiredAt ? holdEndsAt(firstHeld.retiredAt).toISOString() : null, recordsToDelete },
  };
}

/** Days the tenant is reminded to delete records that still point at us. */
export const CLEANUP_REMINDER_DAYS = 30;

/** Detaches a REMOVING domain and deletes its row. False when Vercel could not be reached. */
export async function finishRemoval(domainId: string, opts: { cfg?: VercelDomainsConfig | null; fetchFn?: Fetch } = {}): Promise<boolean> {
  const row = await prisma.siteDomain.findUnique({ where: { id: domainId }, select: ROW });
  if (!row || row.status !== 'REMOVING') return Boolean(!row);
  const cfg = opts.cfg === undefined ? vercelDomainsConfig() : opts.cfg;
  if (!cfg) return false;
  try {
    await removeProjectDomain(cfg, row.hostname, opts.fetchFn);
  } catch (error) {
    logger.error('Could not detach a domain', 'domains', error, { hostname: row.hostname });
    return false;
  }
  const records = detailsOf(row)?.records ?? [];
  const site = await prisma.website.findUnique({ where: { id: row.websiteId }, select: { organizationId: true } });
  await prisma.$transaction([
    prisma.opsJob.create({
      data: {
        kind: 'domain.cleanup',
        subjectType: 'Website',
        subjectId: row.websiteId,
        status: records.length ? 'PENDING' : 'COMPLETED',
        input: {
          hostname: row.hostname,
          organizationId: site?.organizationId ?? null,
          records,
          remindUntil: new Date(Date.now() + CLEANUP_REMINDER_DAYS * 86_400_000).toISOString(),
        } as unknown as Prisma.InputJsonValue,
      },
    }),
    prisma.siteDomain.deleteMany({ where: { id: domainId, status: 'REMOVING' } }),
  ]);
  // PUSH-12: the platform's websites list finds a site by its hostnames.
  publishTracked(topics.site(row.websiteId).domains, topics.admin.websites);
  await recordTransition(domainId, 'REMOVING', 'REMOVING', 'Detached and deleted');
  return true;
}
