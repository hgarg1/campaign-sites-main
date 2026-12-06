import { createHash, randomBytes } from 'node:crypto';
import { lookup, Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { platformDomain } from '@/lib/build-notifications';
import { buildApplyUrl, loadPrivateKey, PROVIDER_ID, type ServiceId } from '@/lib/domain-connect';
import { detailsOf, type DnsRecord, type DomainDetails, type DomainResult } from './site-domains';
import { getDomainConfig, recommended, vercelDomainsConfig, type Fetch, type VercelDomainsConfig } from './vercel-domains';

/**
 * PW-313: "Connect automatically" (docs/CUSTOM_DOMAINS_DESIGN.md §5, steps 5-7).
 *
 * Discovery: TXT `_domainconnect.<apex>` names the provider's API host;
 * `GET https://{host}/v2/{apex}/settings` gives `urlSyncUX` and `urlAPI`; the
 * template-support query must answer 2xx. Any failure means the manual guide
 * (PW-314), never an error page. Results are cached for a while.
 *
 * The provider's hosts come from the tenant's own DNS, so every URL we fetch
 * must be https to a public host (no IPs, no private addresses, no redirects).
 *
 * The callback cannot activate anything: Cloudflare drops `state`, so a
 * callback is only a hint to start the verification poll (PW-304) for a
 * domain the signed-in user may edit.
 */

const TIMEOUT_MS = 3000;
const CACHE_OK_MS = 15 * 60_000;
const CACHE_NO_MS = 5 * 60_000;

export type Discovery =
  | { supported: true; providerId: string; providerName: string; urlSyncUX: string; width: number; height: number }
  | { supported: false; providerId: string | null; reason: string };

export interface DiscoveryDeps {
  txt: (name: string) => Promise<string[]>;
  fetchFn: Fetch;
  isPublicHost: (host: string) => Promise<boolean>;
}

const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^22[4-9]\.|^2[3-5]\d\./];
const PRIVATE_V6 = [/^::1?$/, /^f[cd]/i, /^fe[89ab]/i, /^::ffff:/i];

export function isPrivateAddress(ip: string): boolean {
  return isIP(ip) === 4 ? PRIVATE_V4.some((r) => r.test(ip)) : PRIVATE_V6.some((r) => r.test(ip));
}

/** A hostname (not an IP) whose every address is public. */
export async function isPublicHost(host: string): Promise<boolean> {
  if (!host || isIP(host) || !/^[a-z0-9.-]+$/i.test(host) || !host.includes('.')) return false;
  try {
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address));
  } catch {
    return false;
  }
}

function defaultDeps(): DiscoveryDeps {
  const r = new Resolver({ timeout: TIMEOUT_MS, tries: 1 });
  r.setServers(['1.1.1.1', '8.8.8.8']);
  return {
    txt: async (name) => (await r.resolveTxt(name)).map((c) => c.join('')),
    fetchFn: fetch,
    isPublicHost,
  };
}

async function safeUrl(raw: string, deps: DiscoveryDeps): Promise<URL | null> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  return (await deps.isPublicHost(url.hostname)) ? url : null;
}

async function getJson(url: URL, deps: DiscoveryDeps): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const res = await deps.fetchFn(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = res.ok ? ((await res.json().catch(() => null)) as Record<string, unknown> | null) : null;
  return { status: res.status, body };
}

const cache = new Map<string, { at: number; value: Discovery }>();
export const clearDiscoveryCache = () => cache.clear();

export async function discover(apex: string, serviceId: ServiceId, deps: DiscoveryDeps = defaultDeps(), now = Date.now()): Promise<Discovery> {
  const key = `${apex}|${serviceId}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < (hit.value.supported ? CACHE_OK_MS : CACHE_NO_MS)) return hit.value;

  const value = await (async (): Promise<Discovery> => {
    try {
      const txt = (await deps.txt(`_domainconnect.${apex}`).catch(() => []))[0]?.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
      if (!txt) return { supported: false, providerId: null, reason: 'no _domainconnect record' };
      const settingsUrl = await safeUrl(`https://${txt}/v2/${apex}/settings`, deps);
      if (!settingsUrl) return { supported: false, providerId: null, reason: 'unsafe or invalid provider host' };
      const settings = await getJson(settingsUrl, deps);
      const s = settings.body;
      if (!s) return { supported: false, providerId: null, reason: `settings answered ${settings.status}` };
      const providerId = typeof s.providerId === 'string' ? s.providerId : 'unknown';
      const urlSyncUX = typeof s.urlSyncUX === 'string' ? await safeUrl(s.urlSyncUX, deps) : null;
      const urlAPI = typeof s.urlAPI === 'string' ? await safeUrl(s.urlAPI, deps) : null;
      if (!urlSyncUX || !urlAPI) return { supported: false, providerId, reason: 'no synchronous flow' };
      const templateUrl = new URL(`${urlAPI.href.replace(/\/+$/, '')}/v2/domainTemplates/providers/${PROVIDER_ID}/services/${serviceId}`);
      const template = await deps.fetchFn(templateUrl, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!template.ok) return { supported: false, providerId, reason: `template not onboarded (${template.status})` };
      const name = [s.providerDisplayName, s.providerName].find((v) => typeof v === 'string' && v) as string | undefined;
      const num = (v: unknown, d: number) => (typeof v === 'number' && v >= 300 && v <= 1600 ? v : d);
      return { supported: true, providerId, providerName: name ?? providerId, urlSyncUX: urlSyncUX.href.replace(/\/+$/, ''), width: num(s.width, 750), height: num(s.height, 750) };
    } catch (error) {
      return { supported: false, providerId: null, reason: error instanceof Error ? error.message : 'discovery failed' };
    }
  })();
  cache.set(key, { at: now, value });
  return value;
}

// ─── Events ───────────────────────────────────────────────────────────────────

export type DcEvent = 'discovered' | 'unsupported' | 'apply_started' | 'applied' | 'cancelled' | 'error' | 'verified';

export async function recordDcEvent(provider: string | null, event: DcEvent, domain: { id?: string; hostname?: string } = {}, detail?: string): Promise<void> {
  try {
    await prisma.domainConnectEvent.create({
      data: { provider: provider ?? 'unknown', event, domainId: domain.id ?? null, hostname: domain.hostname ?? null, detail: detail?.slice(0, 300) ?? null },
    });
  } catch (error) {
    logger.warn('Could not record a Domain Connect event', 'domains', { event, error: error instanceof Error ? error.message : String(error) });
  }
}

export interface ProviderStats {
  provider: string;
  discovered: number;
  unsupported: number;
  started: number;
  applied: number;
  cancelled: number;
  errors: number;
  verified: number;
  /** Verified domains per connect attempt, or null before any attempt. */
  successRate: number | null;
}

/** For admins: per provider, how often discovery finds it and connecting ends in a live domain. */
export async function domainConnectStats(sinceDays = 90): Promise<ProviderStats[]> {
  const rows = await prisma.domainConnectEvent.groupBy({
    by: ['provider', 'event'],
    where: { createdAt: { gte: new Date(Date.now() - sinceDays * 86_400_000) } },
    _count: { _all: true },
  });
  const byProvider = new Map<string, ProviderStats>();
  for (const r of rows) {
    const s = byProvider.get(r.provider) ?? { provider: r.provider, discovered: 0, unsupported: 0, started: 0, applied: 0, cancelled: 0, errors: 0, verified: 0, successRate: null };
    const n = r._count._all;
    if (r.event === 'discovered') s.discovered += n;
    else if (r.event === 'unsupported') s.unsupported += n;
    else if (r.event === 'apply_started') s.started += n;
    else if (r.event === 'applied') s.applied += n;
    else if (r.event === 'cancelled') s.cancelled += n;
    else if (r.event === 'error') s.errors += n;
    else if (r.event === 'verified') s.verified += n;
    byProvider.set(r.provider, s);
  }
  return [...byProvider.values()]
    .map((s) => ({ ...s, successRate: s.started ? Math.min(1, s.verified / s.started) : null }))
    .sort((a, b) => b.started - a.started || a.provider.localeCompare(b.provider));
}

// ─── Connect ──────────────────────────────────────────────────────────────────

type Row = { id: string; hostname: string; status: string; websiteId: string; verification: Prisma.JsonValue | null };

/** The template a domain uses: an apex (with its www) is `website`, a subdomain is `website-subdomain`. */
export function serviceFor(details: DomainDetails): { serviceId: ServiceId; host?: string } {
  return details.host === null || details.host === 'www' ? { serviceId: 'website' } : { serviceId: 'website-subdomain', host: details.host };
}

async function pairOf(row: Row, details: DomainDetails): Promise<Row[]> {
  if (serviceFor(details).serviceId === 'website-subdomain') return [row];
  return prisma.siteDomain.findMany({
    where: { websiteId: row.websiteId, hostname: { in: [details.apex, `www.${details.apex}`] } },
    select: { id: true, hostname: true, status: true, websiteId: true, verification: true },
  });
}

/** For the domains page: can this domain connect automatically, and with whom? */
export async function connectOption(websiteId: string, domainId: string, deps?: DiscoveryDeps): Promise<DomainResult<Discovery>> {
  const row = await prisma.siteDomain.findFirst({ where: { id: domainId, websiteId }, select: { id: true, hostname: true, status: true, websiteId: true, verification: true } });
  const details = row && detailsOf(row);
  if (!row || !details) return { ok: false, status: 404, error: 'Domain not found' };
  const found = await discover(details.apex, serviceFor(details).serviceId, deps);
  await recordDcEvent(found.providerId, found.supported ? 'discovered' : 'unsupported', row, found.supported ? undefined : found.reason);
  return { ok: true, status: 200, value: found };
}

export const hashState = (state: string) => createHash('sha256').update(state).digest('hex');

const CONNECTABLE = ['AWAITING_DNS', 'VERIFYING', 'MISCONFIGURED', 'ACTIVE'];

/**
 * Builds the signed apply URL with the records Vercel recommends now (so it
 * is also "Reconnect"), and refreshes the records shown for the manual path.
 */
export async function startConnect(
  websiteId: string,
  domainId: string,
  opts: { deps?: DiscoveryDeps; cfg?: VercelDomainsConfig | null; fetchFn?: Fetch; privateKey?: ReturnType<typeof loadPrivateKey> } = {},
): Promise<DomainResult<{ url: string; width: number; height: number; providerName: string }>> {
  const row = await prisma.siteDomain.findFirst({ where: { id: domainId, websiteId }, select: { id: true, hostname: true, status: true, websiteId: true, verification: true } });
  const details = row && detailsOf(row);
  if (!row || !details) return { ok: false, status: 404, error: 'Domain not found' };
  if (!CONNECTABLE.includes(row.status)) return { ok: false, status: 409, error: 'This domain is not ready to connect yet.' };

  const cfg = opts.cfg === undefined ? vercelDomainsConfig() : opts.cfg;
  const key = opts.privateKey === undefined ? loadPrivateKey() : opts.privateKey;
  if (!cfg || !key) return { ok: false, status: 503, error: 'Connecting automatically is not set up on this server yet. Use the records below.' };

  const { serviceId, host } = serviceFor(details);
  const found = await discover(details.apex, serviceId, opts.deps);
  if (!found.supported) {
    await recordDcEvent(found.providerId, 'unsupported', row, found.reason);
    return { ok: false, status: 409, error: 'Your DNS provider does not support connecting automatically. Use the records below.' };
  }

  const rows = await pairOf(row, details);
  let variables: Record<string, string>;
  const refreshed = new Map<string, DnsRecord[]>();
  try {
    if (serviceId === 'website') {
      const apexRec = recommended(await getDomainConfig(cfg, details.apex, opts.fetchFn));
      const wwwRec = recommended(await getDomainConfig(cfg, `www.${details.apex}`, opts.fetchFn));
      if (!apexRec.ip || !wwwRec.cname) throw new Error('Vercel recommended no records');
      variables = { ip: apexRec.ip, target: wwwRec.cname };
    } else {
      const rec = recommended(await getDomainConfig(cfg, row.hostname, opts.fetchFn));
      if (!rec.cname) throw new Error('Vercel recommended no CNAME');
      variables = { target: rec.cname };
    }
  } catch (error) {
    logger.error('Could not read records for Domain Connect', 'domains', error, { hostname: row.hostname });
    return { ok: false, status: 502, error: 'We could not reach our hosting provider. Try again in a moment.' };
  }
  for (const r of rows) {
    const d = detailsOf(r);
    if (!d) continue;
    refreshed.set(
      r.id,
      d.records.map((x) => (x.purpose !== 'routing' ? x : { ...x, value: x.type === 'A' ? variables.ip ?? x.value : variables.target ?? x.value })),
    );
  }
  // A pending _vercel challenge goes in the same consent, through the `verify` group.
  const challenge = serviceId === 'website' ? [...refreshed.values()].flat().find((x) => x.type === 'TXT' && x.fqdn === `_vercel.${details.apex}`) : undefined;
  if (challenge) variables.vercelverify = challenge.value;

  const state = randomBytes(24).toString('base64url');
  const url = buildApplyUrl(
    {
      urlSyncUX: found.urlSyncUX,
      serviceId,
      domain: details.apex,
      host,
      variables,
      groupId: serviceId === 'website' ? (challenge ? 'apex,verify' : 'apex') : undefined,
      redirectUri: `https://${platformDomain()}/domains/connect/callback?domainId=${encodeURIComponent(row.id)}`,
      state,
    },
    key,
  );

  for (const r of rows) {
    const d = detailsOf(r)!;
    await prisma.siteDomain.update({
      where: { id: r.id },
      data: {
        connectMethod: 'DOMAIN_CONNECT',
        connectStateHash: hashState(state),
        verification: { ...d, records: refreshed.get(r.id) ?? d.records, connect: { providerId: found.providerId, providerName: found.providerName, startedAt: new Date().toISOString() } } as unknown as Prisma.InputJsonValue,
      },
    });
  }
  await recordDcEvent(found.providerId, 'apply_started', row);
  return { ok: true, status: 200, value: { url, width: found.width, height: found.height, providerName: found.providerName } };
}

export type CallbackOutcome = { status: 'checking' | 'cancelled' | 'error'; message: string; stateMatched: boolean; pollStarted: boolean };

/**
 * The provider sent the user back. This activates nothing: the redirect does
 * not prove the records were applied, and `state` may be missing (Cloudflare)
 * or forged. The most it does is start the verification poll for this domain,
 * which the caller has checked the signed-in user may edit.
 */
export async function handleCallback(
  domainId: string,
  input: { error?: string | null; errorDescription?: string | null; state?: string | null },
  startPoll: (domainId: string) => Promise<boolean>,
): Promise<CallbackOutcome> {
  const row = await prisma.siteDomain.findUnique({ where: { id: domainId }, select: { id: true, hostname: true, status: true, connectStateHash: true, verification: true } });
  const provider = (row && detailsOf(row)?.connect?.providerId) ?? null;
  const stateMatched = Boolean(input.state && row?.connectStateHash && hashState(input.state) === row.connectStateHash);
  if (!row) return { status: 'error', message: 'Domain not found.', stateMatched: false, pollStarted: false };

  if (input.error) {
    const cancelled = input.error === 'access_denied' || input.error === 'user_cancel';
    await recordDcEvent(provider, cancelled ? 'cancelled' : 'error', row, input.errorDescription ?? input.error);
    return {
      status: cancelled ? 'cancelled' : 'error',
      message: cancelled
        ? 'Connecting was cancelled. You can try again, or add the records yourself.'
        : `Your DNS provider reported a problem${input.errorDescription ? `: ${input.errorDescription.slice(0, 200)}` : ''}. You can add the records yourself instead.`,
      stateMatched,
      pollStarted: false,
    };
  }

  await recordDcEvent(provider, 'applied', row, stateMatched ? undefined : 'state missing or not ours');
  const pollable = ['AWAITING_DNS', 'VERIFYING', 'MISCONFIGURED'].includes(row.status);
  const pollStarted = pollable ? await startPoll(row.id) : false;
  return { status: 'checking', message: row.status === 'ACTIVE' ? `${row.hostname} is live.` : `Checking ${row.hostname}. This usually takes a few minutes.`, stateMatched, pollStarted };
}
