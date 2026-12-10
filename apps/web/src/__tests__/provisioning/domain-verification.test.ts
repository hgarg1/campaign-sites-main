/**
 * @jest-environment node
 *
 * PW-304: a domain becomes ACTIVE only when Vercel reports its DNS configured
 * and it verified, and it answers over HTTPS. The run polls on a backoff for
 * two days, then stops in a clear waiting state. Live domains are re-checked
 * daily; two failures in a row make one MISCONFIGURED, and the org hears once
 * per incident.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

jest.mock('@/lib/database', () => ({ prisma: require('./helpers/domain-fakes').memoryDb }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
// BILL-7: attaching a domain checks the plan's custom domains; this org is on Legacy (unlimited).
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  entitlements: jest.fn(async () => require('../billing/helpers').fakeEntitlements()),
}));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn(async () => true) }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn(async () => ({ sent: true, emailed: 0 })) }));

import { notifyOrgAdmins } from '@/lib/org-notices';
import { attachDomain, listDomains } from '@/lib/domains/site-domains';
import { beginVerification, recheckDomains, RETRY_MS, stopVerification, verificationCheck } from '@/lib/domains/verification';
import { verifySchedule } from '@/workflows/verify-domain-shared';
import { resetTables, resetVercel, row, vercel, vercelCfg as cfg, vercelFetch as fetchFn } from './helpers/domain-fakes';

const notify = notifyOrgAdmins as jest.Mock;
let tlsUp: Set<string>;
const tlsProbe = async (h: string) => tlsUp.has(h);
const opts = () => ({ cfg, fetchFn, tlsProbe });
const check = (id: string, token = 't1') => verificationCheck(id, token, opts());

beforeEach(() => {
  jest.clearAllMocks();
  resetTables();
  resetVercel();
  tlsUp = new Set();
});

async function attached(name: string) {
  await attachDomain({ id: 'w1', organizationId: 'o1' }, name, { cfg, fetchFn });
  return row(name).id as string;
}

describe('the verification run', () => {
  it('checks quickly at first, then hourly, for two days at most', () => {
    const s = verifySchedule();
    expect(s.slice(0, 3)).toEqual([30, 60, 120]);
    expect(s[s.length - 1]).toBe(3600);
    expect(s.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(48 * 3600);
  });

  it('activates only when DNS, ownership and HTTPS all check out, and says what is missing meanwhile', async () => {
    const id = await attached('vote.janesmith.com');
    expect(await beginVerification(id, 't1')).toBe(true);
    expect(row('vote.janesmith.com').status).toBe('VERIFYING');

    expect(await check(id)).toBe('waiting');
    expect((await listDomains('w1'))[0].problems).toEqual(['The DNS records do not point at us yet.']);

    vercel.configured.add('vote.janesmith.com');
    expect(await check(id)).toBe('waiting');
    expect((await listDomains('w1'))[0].problems).toEqual(['The HTTPS certificate is not ready yet.']);
    expect(notify).not.toHaveBeenCalled();

    tlsUp.add('vote.janesmith.com');
    expect(await check(id)).toBe('active');
    expect(row('vote.janesmith.com').status).toBe('ACTIVE');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ type: 'WEBSITE_DOMAIN_LIVE', organizationId: 'o1', title: 'vote.janesmith.com is live' });
  });

  it('asks Vercel to verify ownership when a TXT challenge is pending', async () => {
    const id = await attached('taken-domain.com');
    await beginVerification(id, 't1');
    vercel.configured.add('taken-domain.com');
    tlsUp.add('taken-domain.com');
    expect(await check(id)).toBe('waiting');
    expect((await listDomains('w1')).find((d) => d.hostname === 'taken-domain.com')!.problems[0]).toMatch(/TXT record for _vercel/);

    vercel.txtPresent.add('taken-domain.com');
    expect(await check(id)).toBe('active');
    expect(vercel.calls.some((c) => c.method === 'POST' && c.url.pathname.endsWith('/verify'))).toBe(true);
  });

  it('a newer run supersedes an older one', async () => {
    const id = await attached('vote.janesmith.com');
    await beginVerification(id, 't1');
    await beginVerification(id, 't2');
    expect(await check(id, 't1')).toBe('superseded');
    expect(await check(id, 't2')).toBe('waiting');
  });

  it('stops after its window in a clear "still waiting for DNS" state', async () => {
    const id = await attached('vote.janesmith.com');
    await beginVerification(id, 't1');
    await check(id);
    expect(await stopVerification(id, 't1')).toBe(true);
    const [view] = await listDomains('w1');
    expect(view.status).toBe('AWAITING_DNS');
    expect(view.guidance).toMatch(/Still waiting for DNS/);
    expect(view.problems).toEqual(['The DNS records do not point at us yet.']);
  });

  it('activation happens only through the check: nothing else moves a domain to ACTIVE', () => {
    const SRC = join(__dirname, '..', '..');
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const f = join(dir, n);
        return statSync(f).isDirectory() ? (n === '__tests__' ? [] : files(f)) : /\.tsx?$/.test(n) ? [f] : [];
      });
    const activating = files(SRC)
      .filter((f) => /moveDomain\([^)]*'ACTIVE'/.test(readFileSync(f, 'utf8')) || /status:\s*'ACTIVE'\s*[,}]/.test(readFileSync(f, 'utf8').replace(/where:\s*\{[^}]*\}/g, '')))
      .map((f) => relative(SRC, f).split('\\').join('/'))
      .filter((f) => f.includes('domain'));
    expect(activating).toEqual(['lib/domains/verification.ts']);
  });
});

describe('the daily re-check', () => {
  async function live(name: string) {
    const id = await attached(name);
    vercel.configured.add(name);
    tlsUp.add(name);
    await beginVerification(id, 't1');
    await check(id);
    expect(row(name).status).toBe('ACTIVE');
    notify.mockClear();
    return id;
  }
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);

  it('a live domain that drifts is MISCONFIGURED after two failed checks, and the org hears once', async () => {
    await live('vote.janesmith.com');
    vercel.configured.delete('vote.janesmith.com');

    expect(await recheckDomains({ ...opts(), now: day(1) })).toMatchObject({ checked: 1, misconfigured: 0 });
    expect(row('vote.janesmith.com').status).toBe('ACTIVE');

    const soon = new Date(day(1).getTime() + RETRY_MS + 60_000);
    expect(await recheckDomains({ ...opts(), now: soon })).toMatchObject({ checked: 1, misconfigured: 1 });
    expect(row('vote.janesmith.com').status).toBe('MISCONFIGURED');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ type: 'WEBSITE_DOMAIN_PROBLEM', title: 'vote.janesmith.com stopped working' });

    await recheckDomains({ ...opts(), now: day(2) });
    expect(notify).toHaveBeenCalledTimes(1);

    vercel.configured.add('vote.janesmith.com');
    expect(await recheckDomains({ ...opts(), now: day(3) })).toMatchObject({ restored: 1 });
    expect(row('vote.janesmith.com').status).toBe('ACTIVE');
    expect(notify.mock.calls[1][0]).toMatchObject({ type: 'WEBSITE_DOMAIN_LIVE' });
  });

  it('one failed check followed by a good one changes nothing', async () => {
    await live('vote.janesmith.com');
    tlsUp.delete('vote.janesmith.com');
    await recheckDomains({ ...opts(), now: day(1) });
    tlsUp.add('vote.janesmith.com');
    await recheckDomains({ ...opts(), now: new Date(day(1).getTime() + RETRY_MS + 60_000) });
    expect(row('vote.janesmith.com').status).toBe('ACTIVE');
    expect(row('vote.janesmith.com').verification.lastCheck.failures).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('new recommended records keep a working domain live, update the records shown, and ask once to reconnect', async () => {
    await live('vote.janesmith.com');
    vercel.cname = 'def456.vercel-dns-017.com';
    expect(await recheckDomains({ ...opts(), now: day(1) })).toMatchObject({ recordsChanged: 1 });
    expect(row('vote.janesmith.com').status).toBe('ACTIVE');
    expect((await listDomains('w1'))[0].records[0].value).toBe('def456.vercel-dns-017.com');
    expect(notify.mock.calls[0][0]).toMatchObject({ type: 'WEBSITE_DOMAIN_PROBLEM', title: 'Update the DNS records for vote.janesmith.com' });
    await recheckDomains({ ...opts(), now: day(2) });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('skips domains checked recently, and does nothing when domains are not configured', async () => {
    await live('vote.janesmith.com');
    expect(await recheckDomains({ ...opts(), now: new Date(Date.now() + 3600_000) })).toMatchObject({ checked: 0 });
    expect(await recheckDomains({ cfg: null, now: day(1) })).toMatchObject({ checked: 0 });
  });
});

describe('the workflow', () => {
  const steps = { beginStep: jest.fn(), checkStep: jest.fn(), stopStep: jest.fn() };
  const sleep = jest.fn(async () => undefined);
  let verifyDomain: (input: { domainId: string; token: string }) => Promise<string>;

  beforeAll(() => {
    jest.isolateModules(() => {
      jest.doMock('workflow', () => ({ sleep }));
      jest.doMock('@/workflows/verify-domain-steps', () => steps);
      verifyDomain = require('@/workflows/verify-domain').verifyDomain;
    });
  });

  it('checks until active, sleeping on the schedule in between', async () => {
    steps.beginStep.mockResolvedValue(true);
    steps.checkStep.mockResolvedValueOnce('waiting').mockResolvedValueOnce('waiting').mockResolvedValueOnce('active');
    expect(await verifyDomain({ domainId: 'd1', token: 't' })).toBe('active');
    expect(sleep.mock.calls).toEqual([['30s'], ['60s']]);
  });

  it('stops after the last check of its window', async () => {
    sleep.mockClear();
    steps.beginStep.mockResolvedValue(true);
    steps.checkStep.mockReset().mockResolvedValue('waiting');
    expect(await verifyDomain({ domainId: 'd1', token: 't' })).toBe('stopped');
    expect(sleep).toHaveBeenCalledTimes(verifySchedule().length);
    expect(steps.stopStep).toHaveBeenCalledWith('d1', 't');
  });
});
