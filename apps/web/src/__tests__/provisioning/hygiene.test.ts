/**
 * @jest-environment node
 *
 * PW-309: the domain parts of the hourly sweep, and the schedule config. The
 * database sweeps (orphaned files, stale previews, LLM log redaction, stuck
 * runs) are checked against PostgreSQL in the sim (`sim/scenarios-hygiene.ts`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

jest.mock('@/lib/database', () => ({ prisma: require('./helpers/domain-fakes').memoryDb }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn(async () => true) }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn(async () => ({ sent: true, emailed: 1 })) }));
jest.mock('@/lib/build-runs', () => ({ runHasEnded: jest.fn(async () => true) }));

import { notifyOrgAdmins } from '@/lib/org-notices';
import { endDomainHolds, finishRemovals, remindDomainCleanups, retentionDays } from '@/lib/hygiene';
import type { DnsLookup } from '@/lib/domains/dns-preflight';
import { resetTables, tables } from './helpers/domain-fakes';

const notify = notifyOrgAdmins as jest.Mock;
const DAY = 86_400_000;
const NOW = new Date('2026-12-20T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const IP = '76.76.21.21';
const RECORDS = [
  { type: 'A', name: '@', fqdn: 'janesmith.com', value: IP, purpose: 'routing' },
  { type: 'CNAME', name: 'www', fqdn: 'www.janesmith.com', value: 'abc.vercel-dns-017.com', purpose: 'routing' },
  { type: 'TXT', name: '_vercel', fqdn: '_vercel.janesmith.com', value: 'vc-domain-verify=x', purpose: 'verification' },
];

let zone: Record<string, { A?: string[]; CNAME?: string[] }>;
let dnsDown: boolean;
const dns: DnsLookup = {
  ns: async () => ['dns1.registrar-servers.com'],
  a: async (n) => { if (dnsDown) throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }); return zone[n]?.A ?? []; },
  aaaa: async () => [],
  cname: async (n) => zone[n]?.CNAME ?? [],
  caa: async () => [],
  txt: async () => [],
};

function cleanupJob(createdAt: Date, extra: Record<string, unknown> = {}) {
  tables.opsJob.push({
    id: `job_${tables.opsJob.length + 1}`,
    kind: 'domain.cleanup',
    subjectType: 'Website',
    subjectId: 'w1',
    status: 'PENDING',
    createdAt,
    input: { hostname: 'janesmith.com', organizationId: 'o1', records: RECORDS, remindUntil: new Date(createdAt.getTime() + 30 * DAY).toISOString() },
    result: null,
    ...extra,
  });
  return tables.opsJob[tables.opsJob.length - 1];
}

beforeEach(() => {
  jest.clearAllMocks();
  resetTables();
  zone = { 'janesmith.com': { A: [IP] }, 'www.janesmith.com': { CNAME: ['abc.vercel-dns-017.com.'] } };
  dnsDown = false;
});

describe('cleanup reminders after a domain is removed', () => {
  it('waits a few days, then reminds the org with the records still pointing at us, and not about TXT or email', async () => {
    const fresh = cleanupJob(ago(1 * DAY));
    const due = cleanupJob(ago(4 * DAY));
    const out = await remindDomainCleanups({ now: NOW, dns });
    expect(out).toEqual({ checked: 1, reminded: 1, cleaned: 0, expired: 0 });
    expect(notify).toHaveBeenCalledTimes(1);
    const notice = notify.mock.calls[0][0];
    expect(notice).toMatchObject({ type: 'WEBSITE_DOMAIN_PROBLEM', organizationId: 'o1', key: `domain-cleanup:${due.id}:0`, actionPath: '/tenant/o1/websites/w1/domains' });
    expect(notice.body).toContain(`A @ ${IP}`);
    expect(notice.body).toContain('CNAME www abc.vercel-dns-017.com');
    expect(notice.body).not.toContain('_vercel');
    expect(due.result).toEqual({ lastRemindedAt: NOW.toISOString() });
    expect(fresh.result).toBeNull();
  });

  it('reminds weekly, not hourly', async () => {
    const job = cleanupJob(ago(10 * DAY), { result: { lastRemindedAt: ago(2 * DAY).toISOString() } });
    expect((await remindDomainCleanups({ now: NOW, dns })).reminded).toBe(0);
    job.result = { lastRemindedAt: ago(8 * DAY).toISOString() };
    expect((await remindDomainCleanups({ now: NOW, dns })).reminded).toBe(1);
    expect(notify.mock.calls[0][0].key).toBe(`domain-cleanup:${job.id}:1`);
  });

  it('closes the job once the records are gone, keeping only a partial cleanup open', async () => {
    const job = cleanupJob(ago(4 * DAY));
    zone['janesmith.com'] = { A: ['198.51.100.4'] };
    expect((await remindDomainCleanups({ now: NOW, dns })).reminded).toBe(1);
    expect(notify.mock.calls[0][0].body).not.toContain(`A @`);

    job.result = null;
    zone['www.janesmith.com'] = {};
    expect(await remindDomainCleanups({ now: NOW, dns })).toMatchObject({ cleaned: 1, reminded: 0 });
    expect(job).toMatchObject({ status: 'COMPLETED', result: { outcome: 'cleaned' } });
  });

  it('stops after 30 days, and does nothing when DNS cannot be asked', async () => {
    const old = cleanupJob(ago(31 * DAY));
    expect((await remindDomainCleanups({ now: NOW, dns })).expired).toBe(1);
    expect(old).toMatchObject({ status: 'COMPLETED', result: { outcome: 'expired' } });

    const job = cleanupJob(ago(4 * DAY));
    dnsDown = true;
    expect(await remindDomainCleanups({ now: NOW, dns })).toEqual({ checked: 1, reminded: 0, cleaned: 0, expired: 0 });
    expect(job.status).toBe('PENDING');
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('domains left REMOVING', () => {
  it('are retried once the request that removed them is long done', async () => {
    tables.siteDomain.push(
      { id: 'd1', hostname: 'a.com', status: 'REMOVING', updatedAt: ago(60 * 60_000) },
      { id: 'd2', hostname: 'b.com', status: 'REMOVING', updatedAt: ago(60_000) },
      { id: 'd3', hostname: 'c.com', status: 'ACTIVE', updatedAt: ago(DAY) },
    );
    const finish = jest.fn(async () => false);
    expect(await finishRemovals({ now: NOW, finish })).toEqual({ finished: 0, pending: 1 });
    expect(finish).toHaveBeenCalledWith('d1');
  });
});

describe('domain holds (SEO-45)', () => {
  it('end after 180 days: the domain is released like any removal', async () => {
    tables.siteDomain.push(
      { id: 'd1', websiteId: 'w1', hostname: 'old.com', status: 'RETIRED', retiredAt: ago(180 * DAY) },
      { id: 'd2', websiteId: 'w1', hostname: 'recent.com', status: 'RETIRED', retiredAt: ago(179 * DAY) },
      { id: 'd3', websiteId: 'w2', hostname: 'live.com', status: 'ACTIVE', retiredAt: null },
    );
    const finish = jest.fn(async () => true);
    expect(await endDomainHolds({ now: NOW, finish })).toEqual({ ended: 1, pending: 0 });
    expect(finish).toHaveBeenCalledWith('d1');
    expect(tables.siteDomain.map((d) => [d.hostname, d.status])).toEqual([['old.com', 'REMOVING'], ['recent.com', 'RETIRED'], ['live.com', 'ACTIVE']]);
  });

  it('leave the domain REMOVING for the retry sweep when Vercel cannot be reached', async () => {
    tables.siteDomain.push({ id: 'd1', websiteId: 'w1', hostname: 'old.com', status: 'RETIRED', retiredAt: ago(200 * DAY) });
    expect(await endDomainHolds({ now: NOW, finish: async () => false })).toEqual({ ended: 0, pending: 1 });
    expect(tables.siteDomain[0].status).toBe('REMOVING');
  });
});

describe('config', () => {
  it('retention days come from env, with a floor of one day', () => {
    expect(retentionDays(undefined, 30)).toBe(30);
    expect(retentionDays('90', 30)).toBe(90);
    expect(retentionDays('0', 30)).toBe(30);
    expect(retentionDays('abc', 30)).toBe(30);
  });

  it('vercel.json has no crons; every schedule is a GET to a route that checks CRON_SECRET', () => {
    const root = join(__dirname, '..', '..', '..', '..', '..');
    const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
    expect(config.crons).toBeUndefined();
    expect(Object.keys(config.schedules).sort()).toEqual(['contribution-sync', 'donate-links', 'governance-sweep', 'hygiene', 'site-monitor']);
    for (const s of Object.values(config.schedules) as Array<{ path: string; requestMethod: string; schedule: string }>) {
      expect(s.requestMethod).toBe('GET');
      expect(s.schedule).toMatch(/^(\d+|\*\/15) \* \* \* \*$/); // hourly, or every 15 minutes (the Hobby minimum)
      const route = readFileSync(join(root, 'apps/web/src/app', s.path, 'route.ts'), 'utf8');
      expect(route).toMatch(/export async function GET/);
      expect(route).toMatch(/if \(!isCronAuthorized\(request\)\)/);
    }
  });
});
