/**
 * PW-403: every hour, each donate link on each live site is fetched to see
 * that it still reaches the processor's page. A broken link alerts the org's
 * owners and admins and the platform admins, once per incident, and a
 * recovery notice follows when it works again.
 *
 * - Links are every https URL on a donation host (ActBlue, WinRed, Anedot)
 *   anywhere in the live release's spec, compared without their query string.
 * - A check follows at most three redirects, each of which must stay https on
 *   a donation host. 2xx is fine. 404, 410 or a redirect elsewhere is a
 *   definite failure and opens an incident at once; 5xx, 429 or a timeout is
 *   transient and opens one only on the second in a row.
 * - Requests to one processor host are spaced at least a second apart, and a
 *   run checks at most `limit` links (oldest check first), so a large fleet
 *   is covered over several runs without hammering a processor.
 * - The state change is a conditional update, so overlapping runs notify once.
 */
import { DONATION_HOSTS } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { createNotification } from '@/lib/notifications';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const HOST_SPACING_MS = 1_000;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const MAX_LINKS_PER_SITE = 10;
const RECHECK_AFTER_MS = 50 * 60_000;
const HOSTS = new Set<string>(DONATION_HOSTS);
const USER_AGENT = 'CampaignSitesLinkCheck/1.0 (+https://campaign-sites.com)';

export type ProbeResult = { kind: 'ok' | 'broken' | 'transient'; statusCode?: number; reason: string };

/** The donate links in a spec: https URLs on a donation host, without query or fragment, at most ten. */
export function donateLinks(spec: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (found.size >= MAX_LINKS_PER_SITE) return;
    if (typeof v === 'string') {
      if (!v.startsWith('https://')) return;
      try {
        const url = new URL(v);
        if (HOSTS.has(url.hostname) && !url.port && !url.username) found.add(`${url.origin}${url.pathname}`);
      } catch {
        /* not a URL */
      }
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(spec);
  return [...found];
}

/** Fetches a donate link the way a supporter's browser would reach it, staying on donation hosts. */
export async function probeDonateLink(url: string, fetchFn: typeof fetch = fetch): Promise<ProbeResult> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await fetchFn(current, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    } catch {
      return { kind: 'transient', reason: 'did not respond (timed out or refused)' };
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      let next: URL | null = null;
      try {
        next = location ? new URL(location, current) : null;
      } catch {
        next = null;
      }
      if (!next || next.protocol !== 'https:' || !HOSTS.has(next.hostname)) {
        return { kind: 'broken', statusCode: res.status, reason: `redirects away from the donation page${next ? ` (to ${next.hostname})` : ''}` };
      }
      current = next.toString();
      continue;
    }
    if (res.ok) return { kind: 'ok', statusCode: res.status, reason: 'reachable' };
    if (res.status === 404 || res.status === 410) return { kind: 'broken', statusCode: res.status, reason: `the page is gone (HTTP ${res.status})` };
    if (res.status === 429 || res.status >= 500) return { kind: 'transient', statusCode: res.status, reason: `the processor answered HTTP ${res.status}` };
    return { kind: 'broken', statusCode: res.status, reason: `the processor answered HTTP ${res.status}` };
  }
  return { kind: 'broken', reason: 'too many redirects' };
}

/** Makes the rows match the live sites' current links: new links added, links no longer live dropped. */
export async function syncDonateLinks(): Promise<{ sites: number; links: number; dropped: number }> {
  const sites = await prisma.website.findMany({
    where: { liveReleaseId: { not: null }, mode: 'NORMAL' },
    select: { id: true, liveRelease: { select: { spec: true } } },
  });
  const wanted = sites.flatMap((s) => donateLinks(s.liveRelease?.spec).map((url) => ({ websiteId: s.id, url })));
  if (wanted.length) await prisma.donateLinkHealth.createMany({ data: wanted, skipDuplicates: true });
  const keep = new Set(wanted.map((w) => `${w.websiteId} ${w.url}`));
  const rows = await prisma.donateLinkHealth.findMany({ select: { id: true, websiteId: true, url: true } });
  const stale = rows.filter((r) => !keep.has(`${r.websiteId} ${r.url}`)).map((r) => r.id);
  if (stale.length) await prisma.donateLinkHealth.deleteMany({ where: { id: { in: stale } } });
  return { sites: sites.length, links: wanted.length, dropped: stale.length };
}

type Deps = { fetchFn?: typeof fetch; sleep?: (ms: number) => Promise<void> };

async function platformAdmins(): Promise<string[]> {
  const admins = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'GLOBAL_ADMIN'] }, deletedAt: null }, select: { id: true } });
  return admins.map((a) => a.id);
}

async function announce(kind: 'broken' | 'recovered', row: { id: string; websiteId: string; url: string; incidentStartedAt: Date }, reason: string): Promise<void> {
  const site = await prisma.website.findUnique({ where: { id: row.websiteId }, select: { id: true, name: true, organizationId: true } });
  if (!site) return;
  const incident = `${row.id}:${row.incidentStartedAt.getTime()}`;
  const broken = kind === 'broken';
  const title = broken ? `Donate link broken on ${site.name}` : `Donate link working again on ${site.name}`;
  const body = broken
    ? `The donate link ${row.url} ${reason}. Supporters who click Donate cannot give. Fix the link in the site's fundraising integration or editor, then publish.`
    : `The donate link ${row.url} works again.`;
  const type = broken ? 'DONATE_LINK_BROKEN' : 'DONATE_LINK_RECOVERED';
  const data = { websiteId: site.id, url: row.url, incident };
  await notifyOrgAdmins({
    type,
    organizationId: site.organizationId,
    key: `${broken ? 'donate-broken' : 'donate-recovered'}:${incident}`,
    title,
    body,
    actionPath: `/tenant/${site.organizationId}/websites/${site.id}/integrations`,
    actionText: broken ? 'Fix the donate link' : 'Open the site',
    data,
  });
  await createNotification({ type, title, body, data, recipientIds: await platformAdmins() });
}

export async function checkDonateLinks(opts: { now?: Date; limit?: number } & Deps = {}): Promise<{ checked: number; ok: number; broken: number; opened: number; recovered: number; links: number }> {
  const now = opts.now ?? new Date();
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const { links } = await syncDonateLinks();
  const due = await prisma.donateLinkHealth.findMany({
    where: { OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(now.getTime() - RECHECK_AFTER_MS) } }] },
    orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    take: opts.limit ?? 100,
  });

  const lastAt = new Map<string, number>();
  const out = { checked: 0, ok: 0, broken: 0, opened: 0, recovered: 0, links };
  for (const row of due) {
    const host = new URL(row.url).hostname;
    const wait = (lastAt.get(host) ?? -Infinity) + HOST_SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt.set(host, Date.now());

    const probe = await probeDonateLink(row.url, opts.fetchFn);
    out.checked += 1;
    const base = { lastCheckedAt: now, lastStatusCode: probe.statusCode ?? null, lastReason: probe.reason };
    try {
      if (probe.kind === 'ok') {
        out.ok += 1;
        const closed = await prisma.donateLinkHealth.updateMany({ where: { id: row.id, status: 'failing' }, data: { ...base, status: 'ok', consecutiveFailures: 0, incidentStartedAt: null } });
        if (closed.count === 1 && row.incidentStartedAt) {
          out.recovered += 1;
          await announce('recovered', { ...row, incidentStartedAt: row.incidentStartedAt }, probe.reason);
        } else if (closed.count === 0) {
          await prisma.donateLinkHealth.update({ where: { id: row.id }, data: { ...base, consecutiveFailures: 0 } });
        }
        continue;
      }
      out.broken += 1;
      const failures = row.consecutiveFailures + 1;
      const opens = probe.kind === 'broken' || failures >= 2;
      const opened = opens ? await prisma.donateLinkHealth.updateMany({ where: { id: row.id, status: 'ok' }, data: { ...base, status: 'failing', consecutiveFailures: failures, incidentStartedAt: now } }) : { count: 0 };
      if (opened.count === 1) {
        out.opened += 1;
        await announce('broken', { ...row, incidentStartedAt: now }, probe.reason);
      } else {
        await prisma.donateLinkHealth.update({ where: { id: row.id }, data: { ...base, consecutiveFailures: failures } });
      }
    } catch (error) {
      logger.warn('Donate link check could not be recorded', 'donate-links', { id: row.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  // PUSH-7: the platform's monitoring page (failing links, last check). Only it shows these, so no
  // site topic. Not awaited: the cron's `waitUntil` keeps it alive.
  if (out.checked) publishSoon(topics.admin.monitoring);
  return out;
}
