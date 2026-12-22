/**
 * PW-407: synthetic checks of every live site, every 15 minutes (the
 * `site-monitor` schedule). Each check fetches the site's home page on its
 * canonical host (the primary custom domain, else <slug>.<platform>) and
 * looks for:
 *
 * - HTTP 200 within 15 seconds;
 * - the release it serves (`<meta name="cs-release">`, set by the renderer)
 *   being the one the web app has live. A different id, or a marker that
 *   disappears after it has been seen, means the site is not serving what we
 *   published (defacement, or a cache that did not purge);
 * - the "Paid for by" line from the live release in the page;
 * - a TLS certificate valid for at least 14 more days;
 * - SEO-46: what search engines see. The home page answers 200 itself (no
 *   redirect), is not noindex (a test site must be), names the canonical host;
 *   robots.txt does not block the site and sitemap.xml answers. A site in
 *   maintenance or suspended is checked against the status SEO-42 gives it.
 *   A site whose candidate staff have not confirmed yet must be noindex (SEO-47).
 * - SEO-47: once a day, Google Web Risk is asked whether the address is listed
 *   for malware, phishing or unwanted software (when WEB_RISK_API_KEY is set).
 *
 * A failed check is retried once a few seconds later before it counts. An
 * incident opens on the first confirmed failure, so an outage alerts within
 * one check interval; the org's owners and admins and the platform admins
 * hear once per incident and once on recovery (conditional state change, so
 * overlapping runs cannot double-notify). Each check is recorded in
 * `site_checks` (kept 30 days) for the admin monitoring page.
 */
import { connect } from 'node:tls';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { purgeSite } from '@campaignsites/provisioning-core';
import { createNotification } from '@/lib/notifications';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { platformSiteHost } from '@/lib/site-address';
import { servingWhere } from '@/lib/domains/serving';

export const CHECK_INTERVAL_MS = 15 * 60_000;
export const TLS_WARN_DAYS = 14;
const TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 3_000;
const CONCURRENCY = 5;
const KEEP_CHECKS_MS = 30 * 86_400_000;
const USER_AGENT = 'CampaignSitesMonitor/1.0 (+https://campaign-sites.com)';

export interface Expectation {
  releaseId: string;
  /** The live release's "Paid for by" line, if it has one. */
  paidForBy: string | null;
  /** The marker was present last time, so its absence now is a problem. */
  markerSeen: boolean;
  /** SEO-46: the site's mode, and when it last changed (for the 14-day suspension rule). */
  mode?: 'NORMAL' | 'MAINTENANCE' | 'SUSPENDED';
  modeSince?: number | null;
  /** SEO-46: check what search engines see. Absent, only the page itself is checked. */
  search?: { canonicalHost: string; testSite: boolean; identityPending?: boolean };
}

export const SAFETY_CHECK_MS = 86_400_000;
const WEB_RISK_TYPES = ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE'];

/**
 * SEO-47: the threat lists Google Web Risk has this URL on ([] when none), or
 * null when the lookup is not configured or failed. Web Risk is the commercial
 * counterpart of the Safe Browsing Lookup API, whose terms rule out commercial use.
 */
export async function webRiskLookup(url: string, fetchFn: typeof fetch = fetch): Promise<string[] | null> {
  const key = process.env.WEB_RISK_API_KEY;
  if (!key) return null;
  const q = new URLSearchParams([...WEB_RISK_TYPES.map((t) => ['threatTypes', t]), ['uri', url], ['key', key]]);
  try {
    const res = await fetchFn(`https://webrisk.googleapis.com/v1/uris:search?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { threat?: { threatTypes?: string[] } };
    return body.threat?.threatTypes ?? [];
  } catch {
    return null;
  }
}

const THREAT_WORDS: Record<string, string> = { MALWARE: 'malware', SOCIAL_ENGINEERING: 'phishing', UNWANTED_SOFTWARE: 'unwanted software' };
export const threatProblem = (threats: string[]) =>
  `Google lists this site for ${threats.map((t) => THREAT_WORDS[t] ?? t.toLowerCase()).join(' and ')}: browsers warn visitors away and search drops it`;

/** SEO-42: the status the home page should answer in each mode. */
export function expectedStatus(e: Pick<Expectation, 'mode' | 'modeSince'>, now: number): 200 | 503 | 404 {
  if (e.mode === 'MAINTENANCE') return 503;
  if (e.mode === 'SUSPENDED') return e.modeSince != null && now - e.modeSince >= SUSPENSION_GRACE_MS ? 404 : 503;
  return 200;
}
export const SUSPENSION_GRACE_MS = 14 * 86_400_000;

const tagAttr = (tag: string, name: string) => new RegExp(`\\b${name}=["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? null;

/** Does the page or its headers tell search engines not to index it? */
export function isNoindex(html: string, headers: Headers): boolean {
  if (/noindex/i.test(headers.get('x-robots-tag') ?? '')) return true;
  return (html.match(/<meta\b[^>]*>/gi) ?? []).some((t) => /^(robots|googlebot)$/i.test(tagAttr(t, 'name') ?? '') && /noindex/i.test(tagAttr(t, 'content') ?? ''));
}

/** The host of the page's canonical link, or null. */
export function canonicalHostOf(html: string): string | null {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/^canonical$/i.test(tagAttr(tag, 'rel') ?? '')) continue;
    try {
      return new URL(tagAttr(tag, 'href') ?? '').host;
    } catch {
      return null;
    }
  }
  return null;
}

/** SEO-46: robots.txt and sitemap.xml of a live, indexable site. */
async function crawlProblems(host: string, fetchFn: typeof fetch): Promise<string[]> {
  const problems: string[] = [];
  const get = (path: string) =>
    fetchFn(`https://${host}${path}`, { headers: { 'User-Agent': USER_AGENT }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
  try {
    const robots = await get('/robots.txt');
    const text = await robots.text();
    if (robots.status !== 200) problems.push(`robots.txt answered HTTP ${robots.status}`);
    else if (/^\s*Disallow:\s*\/\s*$/m.test(text)) problems.push('robots.txt blocks search engines from the whole site');
  } catch {
    problems.push('robots.txt did not respond');
  }
  try {
    const sitemap = await get('/sitemap.xml');
    await sitemap.arrayBuffer();
    if (sitemap.status !== 200) problems.push(`sitemap.xml answered HTTP ${sitemap.status}`);
  } catch {
    problems.push('sitemap.xml did not respond');
  }
  return problems;
}

export interface Probe {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  servedReleaseId: string | null;
  tlsExpiresAt: Date | null;
  problems: string[];
}

export interface MonitorDeps {
  fetchFn?: typeof fetch;
  tlsExpiry?: (host: string) => Promise<Date | null>;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
  /** SEO-47: Google Web Risk; defaults to `webRiskLookup`. */
  webRisk?: (url: string) => Promise<string[] | null>;
  /** SEO-43: drops the renderer's copy when it serves the wrong release. */
  purge?: (site: { id: string; slug: string; hostnames: string[] }) => Promise<boolean>;
}

const decode = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ');

export function releaseMarker(html: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/\bname=["']cs-release["']/i.test(tag)) continue;
    return /\bcontent=["']([^"']+)["']/i.exec(tag)?.[1] ?? null;
  }
  return null;
}

/** The certificate's expiry for a host on 443, or null when it cannot be read. */
export function tlsExpiry(host: string): Promise<Date | null> {
  return new Promise((resolve) => {
    const socket = connect({ host, port: 443, servername: host, timeout: 5_000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      const at = cert?.valid_to ? new Date(cert.valid_to) : null;
      resolve(at && !Number.isNaN(at.getTime()) ? at : null);
    });
    socket.on('error', () => resolve(null));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

export async function probeSite(host: string, expect: Expectation, deps: MonitorDeps = {}): Promise<Probe> {
  const fetchFn = deps.fetchFn ?? fetch;
  const clock = deps.clock ?? Date.now;
  const problems: string[] = [];
  const started = clock();
  let statusCode: number | null = null;
  let html = '';
  let headers = new Headers();
  const want = expectedStatus(expect, started);
  try {
    // SEO-46: redirects are not followed: a home page that redirects is a problem in itself.
    const res = await fetchFn(`https://${host}/`, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    statusCode = res.status;
    headers = res.headers;
    html = await res.text();
    if (res.status >= 300 && res.status < 400) problems.push(`the home page redirects (HTTP ${res.status} to ${res.headers.get('location') ?? 'nowhere'})`);
    else if (res.status !== want) {
      problems.push(want === 200 ? `the home page answered HTTP ${res.status}` : `the home page answered HTTP ${res.status}, not the ${want} a site in ${expect.mode?.toLowerCase()} should`);
    } else if (want === 503 && !res.headers.get('retry-after')) problems.push('the 503 carries no Retry-After, so search engines do not know to come back');
  } catch {
    problems.push('the site did not respond within 15 seconds');
  }
  const latencyMs = statusCode === null ? null : clock() - started;

  const served = html ? releaseMarker(html) : null;
  if (statusCode === 200 && want === 200) {
    if (served && served !== expect.releaseId) problems.push(`the site is serving release ${served}, not the live release ${expect.releaseId}`);
    else if (!served && expect.markerSeen) problems.push('the page no longer carries the release marker: it may not be the page we published');
    if (expect.paidForBy && !decode(html).includes(decode(expect.paidForBy).trim())) problems.push('the "Paid for by" disclaimer is missing from the home page');
    if (expect.search) {
      const noindex = isNoindex(html, headers);
      if (expect.search.testSite) {
        if (!noindex) problems.push('this test site is not marked noindex, so search engines may list it');
      } else if (expect.search.identityPending) {
        if (!noindex) problems.push('the candidate is not confirmed yet, but the site is not marked noindex, so search engines may list it');
      } else {
        if (noindex) problems.push('the home page tells search engines not to index it (noindex)');
        const canonical = canonicalHostOf(html);
        if (!canonical) problems.push('the home page names no canonical address');
        else if (canonical !== expect.search.canonicalHost) problems.push(`the canonical address is on ${canonical}, not ${expect.search.canonicalHost}`);
        problems.push(...(await crawlProblems(host, fetchFn)));
      }
    }
  }

  const tlsExpiresAt = await (deps.tlsExpiry ?? tlsExpiry)(host);
  if (tlsExpiresAt) {
    const days = Math.floor((tlsExpiresAt.getTime() - clock()) / 86_400_000);
    if (days < TLS_WARN_DAYS) problems.push(days < 0 ? 'the TLS certificate has expired' : `the TLS certificate expires in ${days} day${days === 1 ? '' : 's'}`);
  }
  return { ok: problems.length === 0, statusCode, latencyMs, servedReleaseId: served, tlsExpiresAt, problems };
}

type LiveSite = {
  id: string;
  name: string;
  slug: string;
  organizationId: string;
  host: string;
  expect: Expectation;
  monitor: { status: string; incidentStartedAt: Date | null; safetyCheckedAt?: Date | null; safetyThreats?: string[] } | null;
};

async function liveSites(now: Date, limit: number): Promise<{ due: LiveSite[]; liveIds: string[] }> {
  const sites = await prisma.website.findMany({
    // SEO-46: sites in maintenance or suspended are checked against their SEO-42 status.
    where: { liveReleaseId: { not: null }, mode: { in: ['NORMAL', 'MAINTENANCE', 'SUSPENDED'] } },
    select: {
      id: true,
      name: true,
      slug: true,
      mode: true,
      modeChangedAt: true,
      testSite: true,
      identityConfirmedAt: true,
      organizationId: true,
      liveReleaseId: true,
      liveRelease: { select: { spec: true } },
      domains: { where: { AND: [servingWhere(now), { isPrimary: true }] }, select: { hostname: true } },
      monitor: { select: { status: true, incidentStartedAt: true, lastCheckedAt: true, servedReleaseId: true, safetyCheckedAt: true, safetyThreats: true } },
    },
  });
  const cutoff = now.getTime() - CHECK_INTERVAL_MS + 60_000;
  const due = sites
    .filter((s) => !s.monitor?.lastCheckedAt || s.monitor.lastCheckedAt.getTime() <= cutoff)
    .sort((a, b) => (a.monitor?.lastCheckedAt?.getTime() ?? 0) - (b.monitor?.lastCheckedAt?.getTime() ?? 0))
    .slice(0, limit)
    .map((s) => {
      const spec = s.liveRelease?.spec as { chrome?: { footer?: { paidForBy?: string } } } | null;
      return {
        id: s.id,
        name: s.name,
        slug: s.slug,
        organizationId: s.organizationId,
        host: s.domains[0]?.hostname ?? platformSiteHost(s.slug),
        expect: {
          releaseId: s.liveReleaseId as string,
          paidForBy: spec?.chrome?.footer?.paidForBy?.trim() || null,
          markerSeen: Boolean(s.monitor?.servedReleaseId),
          mode: s.mode as Expectation['mode'],
          modeSince: s.modeChangedAt?.getTime() ?? null,
          search: { canonicalHost: s.domains[0]?.hostname ?? platformSiteHost(s.slug), testSite: s.testSite, identityPending: !s.testSite && s.identityConfirmedAt === null },
        },
        monitor: s.monitor
          ? { status: s.monitor.status, incidentStartedAt: s.monitor.incidentStartedAt, safetyCheckedAt: s.monitor.safetyCheckedAt, safetyThreats: s.monitor.safetyThreats }
          : null,
      };
    });
  return { due, liveIds: sites.map((s) => s.id) };
}

async function platformAdmins(): Promise<string[]> {
  const admins = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'GLOBAL_ADMIN'] }, deletedAt: null }, select: { id: true } });
  return admins.map((a) => a.id);
}

async function announce(kind: 'problem' | 'recovered', site: LiveSite, incidentStartedAt: Date, problems: string[]): Promise<void> {
  const problem = kind === 'problem';
  const type = problem ? 'SITE_PROBLEM' : 'SITE_RECOVERED';
  const title = problem ? `${site.name} has a problem` : `${site.name} is back to normal`;
  const body = problem ? `Our check of https://${site.host}/ found that ${problems.join('; ')}. We are looking into it.` : `https://${site.host}/ passes its checks again.`;
  const incident = `${site.id}:${incidentStartedAt.getTime()}`;
  const data = { websiteId: site.id, host: site.host, problems, incident };
  await notifyOrgAdmins({
    type,
    organizationId: site.organizationId,
    key: `${problem ? 'site-problem' : 'site-recovered'}:${incident}`,
    title,
    body,
    actionPath: `/tenant/${site.organizationId}/websites/${site.id}`,
    actionText: 'Open the site',
    data,
  });
  await createNotification({ type, title, body, data, recipientIds: await platformAdmins() });
}

async function checkOne(site: LiveSite, now: Date, deps: MonitorDeps): Promise<'up' | 'down'> {
  let probe = await probeSite(site.host, site.expect, deps);
  if (probe.servedReleaseId && probe.servedReleaseId !== site.expect.releaseId) {
    // SEO-43: a purge that never landed. Drop the stale copy; the retry below then sees the live release.
    await (deps.purge ?? purgeSite)({ id: site.id, slug: site.slug, hostnames: [site.host] });
  }
  if (!probe.ok) {
    await (deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(RETRY_DELAY_MS);
    probe = await probeSite(site.host, site.expect, deps);
  }
  // SEO-47: a Web Risk listing is a problem until a later daily lookup clears it.
  let threats = site.monitor?.safetyThreats ?? [];
  let safety = {};
  if (!site.monitor?.safetyCheckedAt || now.getTime() - site.monitor.safetyCheckedAt.getTime() >= SAFETY_CHECK_MS) {
    const found = await (deps.webRisk ?? ((url: string) => webRiskLookup(url, deps.fetchFn)))(`https://${site.host}/`);
    if (found) {
      threats = found;
      safety = { safetyCheckedAt: now, safetyThreats: found };
    }
  }
  if (threats.length) probe = { ...probe, ok: false, problems: [...probe.problems, threatProblem(threats)] };
  const problems = probe.problems as unknown as Prisma.InputJsonValue;
  await prisma.siteCheck.create({ data: { websiteId: site.id, checkedAt: now, ok: probe.ok, statusCode: probe.statusCode, latencyMs: probe.latencyMs, problems } });
  const fields = { ...safety, problems, lastCheckedAt: now, lastStatusCode: probe.statusCode, lastLatencyMs: probe.latencyMs, tlsExpiresAt: probe.tlsExpiresAt, ...(probe.servedReleaseId ? { servedReleaseId: probe.servedReleaseId } : {}) };
  await prisma.siteMonitor.upsert({ where: { websiteId: site.id }, create: { websiteId: site.id }, update: {} });

  if (probe.ok) {
    const closed = await prisma.siteMonitor.updateMany({ where: { websiteId: site.id, status: 'down' }, data: { ...fields, status: 'up', incidentStartedAt: null } });
    if (closed.count === 1 && site.monitor?.incidentStartedAt) await announce('recovered', site, site.monitor.incidentStartedAt, []);
    else if (closed.count === 0) await prisma.siteMonitor.update({ where: { websiteId: site.id }, data: fields });
    return 'up';
  }
  const opened = await prisma.siteMonitor.updateMany({ where: { websiteId: site.id, status: 'up' }, data: { ...fields, status: 'down', incidentStartedAt: now } });
  if (opened.count === 1) await announce('problem', site, now, probe.problems);
  else await prisma.siteMonitor.update({ where: { websiteId: site.id }, data: fields });
  return 'down';
}

export async function runSiteMonitor(opts: { now?: Date; limit?: number } & MonitorDeps = {}): Promise<{ live: number; checked: number; up: number; down: number; failed: number }> {
  const now = opts.now ?? new Date();
  const { due, liveIds } = await liveSites(now, opts.limit ?? 200);
  // Sites no longer live stop being monitored; history goes after 30 days.
  await prisma.siteMonitor.deleteMany({ where: { websiteId: { notIn: liveIds } } });
  await prisma.siteCheck.deleteMany({ where: { checkedAt: { lt: new Date(now.getTime() - KEEP_CHECKS_MS) } } });

  const out = { live: liveIds.length, checked: 0, up: 0, down: 0, failed: 0 };
  for (let i = 0; i < due.length; i += CONCURRENCY) {
    await Promise.all(
      due.slice(i, i + CONCURRENCY).map(async (site) => {
        try {
          out[await checkOne(site, now, opts)] += 1;
          out.checked += 1;
        } catch (error) {
          out.failed += 1;
          logger.warn('Site check could not be recorded', 'site-monitor', { websiteId: site.id, error: error instanceof Error ? error.message : String(error) });
        }
      }),
    );
  }
  // PUSH-7: the platform's monitoring page (uptime, incidents). Only it shows these checks, so no
  // site topic. Not awaited: the cron's `waitUntil` keeps it alive.
  if (out.checked) publishSoon(topics.admin.monitoring);
  return out;
}

// ─── The admin monitoring page ──────────────────────────────────────────────

export interface ServiceRow {
  name: string;
  status: 'UP' | 'DOWN' | 'DEGRADED';
  uptime: number | null;
  latency: number | null;
  load: number | null;
  lastChecked: string;
  message?: string;
}

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 10_000) / 100);

/** Real figures only: what the monitors recorded, and a database round trip timed now. */
export async function monitoringHealth(now = new Date()): Promise<ServiceRow[]> {
  const since = new Date(now.getTime() - 86_400_000);
  const [monitors, checks, okChecks, latency, links, failingLinks, lastLinkCheck] = await Promise.all([
    prisma.siteMonitor.findMany({ select: { status: true, lastCheckedAt: true } }),
    prisma.siteCheck.count({ where: { checkedAt: { gte: since } } }),
    prisma.siteCheck.count({ where: { checkedAt: { gte: since }, ok: true } }),
    prisma.siteCheck.aggregate({ where: { checkedAt: { gte: since }, latencyMs: { not: null } }, _avg: { latencyMs: true } }),
    prisma.donateLinkHealth.count(),
    prisma.donateLinkHealth.count({ where: { status: 'failing' } }),
    prisma.donateLinkHealth.aggregate({ _max: { lastCheckedAt: true } }),
  ]);
  const down = monitors.filter((m) => m.status === 'down').length;
  const lastSiteCheck = monitors.reduce<Date | null>((a, m) => (m.lastCheckedAt && (!a || m.lastCheckedAt > a) ? m.lastCheckedAt : a), null);

  const dbStart = Date.now();
  let dbOk = true;
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbOk = false;
  }
  const dbMs = Date.now() - dbStart;

  return [
    {
      name: 'Live sites',
      status: down === 0 ? 'UP' : down === monitors.length ? 'DOWN' : 'DEGRADED',
      uptime: pct(okChecks, checks),
      latency: latency._avg.latencyMs === null ? null : Math.round(latency._avg.latencyMs),
      load: pct(down, monitors.length),
      lastChecked: (lastSiteCheck ?? now).toISOString(),
      message: `${monitors.length} monitored, ${down} with a problem; ${checks} checks in 24 hours`,
    },
    {
      name: 'Donate links',
      status: failingLinks === 0 ? 'UP' : failingLinks === links ? 'DOWN' : 'DEGRADED',
      uptime: null,
      latency: null,
      load: pct(failingLinks, links),
      lastChecked: (lastLinkCheck._max.lastCheckedAt ?? now).toISOString(),
      message: `${links} links tracked, ${failingLinks} broken`,
    },
    {
      name: 'Database',
      status: dbOk ? 'UP' : 'DOWN',
      uptime: null,
      latency: dbOk ? dbMs : null,
      load: null,
      lastChecked: now.toISOString(),
      message: 'A round trip timed just now',
    },
  ];
}

/**
 * Open incidents (sites with a problem, broken donate links, contributions the
 * CRM sync gave up on), as the alerts list shows them. `subject` is the site's
 * or organization's name the message starts with (the app shows it apart, MOB-30).
 */
export async function monitoringAlerts() {
  const [sites, links, deadLatest, deadCounts] = await Promise.all([
    prisma.siteMonitor.findMany({ where: { status: 'down' }, select: { websiteId: true, problems: true, incidentStartedAt: true, website: { select: { name: true } } } }),
    prisma.donateLinkHealth.findMany({ where: { status: 'failing' }, select: { id: true, url: true, lastReason: true, incidentStartedAt: true, website: { select: { name: true } } } }),
    // PW-405: one alert per org, with its latest reason.
    prisma.contributionEvent.findMany({
      where: { syncStatus: 'dead' },
      orderBy: { receivedAt: 'desc' },
      distinct: ['organizationId'],
      select: { organizationId: true, syncError: true, receivedAt: true, organization: { select: { name: true } } },
    }),
    prisma.contributionEvent.groupBy({ by: ['organizationId'], where: { syncStatus: 'dead' }, _count: { _all: true } }),
  ]);
  const deadCount = new Map(deadCounts.map((c) => [c.organizationId, c._count._all]));
  return [
    ...sites.map((s) => ({
      // An alert's id, not a change topic.
      id: ['site', s.websiteId].join(':'),
      level: 'CRITICAL' as const,
      type: 'SITE',
      subject: s.website.name,
      message: `${s.website.name}: ${(s.problems as string[]).join('; ')}`,
      status: 'NEW' as const,
      triggeredAt: (s.incidentStartedAt ?? new Date()).toISOString(),
      acknowledgedAt: null,
      resolvedAt: null,
      acknowledgedBy: null,
      resolvedBy: null,
      metadata: { websiteId: s.websiteId },
    })),
    ...links.map((l) => ({
      id: `donate:${l.id}`,
      level: 'WARNING' as const,
      type: 'DONATE_LINK',
      subject: l.website.name,
      message: `${l.website.name}: ${l.url} ${l.lastReason ?? 'is failing'}`,
      status: 'NEW' as const,
      triggeredAt: (l.incidentStartedAt ?? new Date()).toISOString(),
      acknowledgedAt: null,
      resolvedAt: null,
      acknowledgedBy: null,
      resolvedBy: null,
      metadata: { url: l.url },
    })),
    ...deadLatest.map((d) => {
      const n = deadCount.get(d.organizationId) ?? 1;
      return {
        id: `contributions:${d.organizationId}`,
        level: 'WARNING' as const,
        type: 'CONTRIBUTION_SYNC',
        subject: d.organization.name,
        message: `${d.organization.name}: ${n} contribution${n === 1 ? '' : 's'} not sent to the CRM. ${d.syncError ?? ''}`.trim(),
        status: 'NEW' as const,
        triggeredAt: d.receivedAt.toISOString(),
        acknowledgedAt: null,
        resolvedAt: null,
        acknowledgedBy: null,
        resolvedBy: null,
        metadata: { organizationId: d.organizationId, count: n },
      };
    }),
  ];
}
