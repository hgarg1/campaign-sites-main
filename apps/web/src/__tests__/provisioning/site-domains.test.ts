/**
 * @jest-environment node
 *
 * PW-303: connecting a custom domain. Names are normalized and split with the
 * Public Suffix List; an apex comes with its www; one site per host,
 * platform-wide; DNS values come from Vercel's config for the renderer
 * project; a 409 from Vercel is a CONFLICT with guidance; removal detaches
 * and leaves a cleanup job with the records to delete.
 */

jest.mock('@/lib/database', () => ({ prisma: require('./helpers/domain-fakes').memoryDb }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
// BILL-7: attaching a domain checks the plan's custom domains; this org is on Legacy (unlimited).
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  entitlements: jest.fn(async () => require('../billing/helpers').fakeEntitlements()),
}));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn(async () => true) }));
const mockTracked = jest.fn();
jest.mock('@/lib/live-tracked', () => ({ ...jest.requireActual('@/lib/live-tracked'), publishTracked: (...t: string[]) => mockTracked(...t) }));

import { revalidateSite } from '@campaignsites/provisioning-core';
import { parseHostname } from '@/lib/domains/hostnames';
import { attachDomain, canMove, listDomains, moveDomain, removeDomain } from '@/lib/domains/site-domains';
import { recommended, vercelDomainsConfig } from '@/lib/domains/vercel-domains';
import { resetTables, resetVercel, row, tables, vercel, vercelCfg as cfg, vercelFetch as fetchFn } from './helpers/domain-fakes';
import { entitlements } from '@/lib/billing/entitlements';

const site = { id: 'w1', organizationId: 'o1' };
const attach = (name: string, opts: { cfg?: typeof cfg | null } = {}) => attachDomain(site, name, { cfg: opts.cfg === undefined ? cfg : opts.cfg, fetchFn });
const remove = (id: string) => removeDomain(site, id, { cfg, fetchFn });
const removeHeld = (id: string) => removeDomain(site, id, { cfg, fetchFn, hold: true });
/** Takes an attached domain straight to ACTIVE, as verification would. */
const goLive = async (name: string) => {
  const id = row(name).id;
  await moveDomain(id, 'VERIFYING', 'found');
  await moveDomain(id, 'ACTIVE', 'verified');
  return id;
};

beforeEach(() => {
  jest.clearAllMocks();
  resetTables();
  resetVercel();
});

describe('parseHostname', () => {
  it('normalizes what people type', () => {
    expect(parseHostname('  JaneSmith.com ')).toMatchObject({ ok: true, hostname: 'janesmith.com', apex: 'janesmith.com', host: null, withWww: true, primary: 'apex' });
    expect(parseHostname('https://www.janesmith.com/donate?x=1')).toMatchObject({ ok: true, hostname: 'janesmith.com', primary: 'www' });
    expect(parseHostname('vote.janesmith.com.')).toMatchObject({ ok: true, hostname: 'vote.janesmith.com', apex: 'janesmith.com', host: 'vote', withWww: false });
  });

  it('splits with the Public Suffix List, and converts international names to punycode', () => {
    expect(parseHostname('janesmith.co.uk')).toMatchObject({ ok: true, apex: 'janesmith.co.uk', host: null });
    expect(parseHostname('vote.janesmith.co.uk')).toMatchObject({ ok: true, apex: 'janesmith.co.uk', host: 'vote' });
    expect(parseHostname('bürgermeister-müller.de')).toMatchObject({ ok: true, hostname: 'xn--brgermeister-mller-m6bn.de' });
  });

  it('refuses what cannot be a custom domain', () => {
    for (const bad of ['', '192.0.2.1', 'co.uk', 'localhost', '*.janesmith.com', 'jordan.campaign-sites.com', 'campaign-sites.com', 'bad_label.com', '-x.com', 'x.notatld']) {
      expect(parseHostname(bad).ok).toBe(false);
    }
  });
});

describe('the Vercel client', () => {
  it('reads the rank-1 recommendation, whatever order it comes in', () => {
    expect(recommended({ misconfigured: true, recommendedIPv4: [{ rank: 2, value: ['b'] }, { rank: 1, value: ['a'] }], recommendedCNAME: [{ rank: 1, value: 'x.vercel-dns.com.' }] })).toEqual({ ip: 'a', cname: 'x.vercel-dns.com' });
  });

  it('is off until its environment is set', () => {
    expect(vercelDomainsConfig({})).toBeNull();
    expect(vercelDomainsConfig({ VERCEL_API_TOKEN: 't', RENDERER_VERCEL_PROJECT: 'p' })).toEqual({ token: 't', teamId: null, project: 'p' });
  });
});

describe('attachDomain', () => {
  it('attaches an apex and its www, www redirecting, with records from Vercel’s config', async () => {
    const out = await attach('janesmith.com');
    expect(out).toMatchObject({ ok: true, status: 201 });
    const adds = vercel.calls.filter((c) => c.method === 'POST');
    expect(adds.map((c) => c.body)).toEqual([{ name: 'janesmith.com' }, { name: 'www.janesmith.com', redirect: 'janesmith.com', redirectStatusCode: 308 }]);
    expect(adds[0].url.searchParams.get('teamId')).toBe('team_1');

    const domains = await listDomains('w1');
    expect(domains.map((d) => [d.hostname, d.status, d.isPrimary, d.redirectTo])).toEqual([
      ['janesmith.com', 'AWAITING_DNS', true, null],
      ['www.janesmith.com', 'AWAITING_DNS', false, 'janesmith.com'],
    ]);
    expect(domains[0].records).toEqual([{ type: 'A', name: '@', fqdn: 'janesmith.com', value: '203.0.113.7', purpose: 'routing' }]);
    expect(domains[1].records).toEqual([{ type: 'CNAME', name: 'www', fqdn: 'www.janesmith.com', value: 'abc123.vercel-dns-017.com', purpose: 'routing' }]);
  });

  it('makes www the main address when that is what was typed', async () => {
    await attach('www.janesmith.com');
    expect(row('www.janesmith.com')).toMatchObject({ isPrimary: true });
    expect(row('janesmith.com').verification.redirectTo).toBe('www.janesmith.com');
  });

  it('attaches a subdomain alone, with a CNAME', async () => {
    await attach('vote.janesmith.co.uk');
    expect(tables.siteDomain).toHaveLength(1);
    expect(row('vote.janesmith.co.uk').verification.records).toEqual([
      { type: 'CNAME', name: 'vote', fqdn: 'vote.janesmith.co.uk', value: 'abc123.vercel-dns-017.com', purpose: 'routing' },
    ]);
  });

  it('adds the TXT challenge when Vercel asks for one', async () => {
    await attach('vote.taken-domain.com'.replace('vote.', ''));
    const records = row('taken-domain.com').verification.records;
    expect(records).toContainEqual({ type: 'TXT', name: '_vercel', fqdn: '_vercel.taken-domain.com', value: 'vc-domain-verify=abc', purpose: 'verification' });
  });

  it('refuses a name another site has, before calling Vercel', async () => {
    tables.siteDomain.push({ id: 'd_other', websiteId: 'w2', hostname: 'janesmith.com', status: 'ACTIVE', verification: null });
    expect(await attach('janesmith.com')).toEqual({ ok: false, status: 409, error: 'That domain is already connected to another site.' });
    expect(vercel.calls).toHaveLength(0);
  });

  it('turns a 409 from another Vercel project into CONFLICT with guidance, and retries cleanly', async () => {
    vercel.elsewhere.add('vote.janesmith.com');
    const out = await attach('vote.janesmith.com');
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(row('vote.janesmith.com').status).toBe('CONFLICT');
    expect((await listDomains('w1'))[0].guidance).toMatch(/another Vercel project/);

    vercel.elsewhere.delete('vote.janesmith.com');
    expect(await attach('vote.janesmith.com')).toMatchObject({ ok: true });
    expect(row('vote.janesmith.com').status).toBe('AWAITING_DNS');
    expect(tables.siteDomain).toHaveLength(1);
  });

  it('treats a 409 for a domain already in our project as attached (a retry after a timeout)', async () => {
    vercel.ours.set('vote.janesmith.com', { redirect: null });
    expect(await attach('vote.janesmith.com')).toMatchObject({ ok: true });
    expect(row('vote.janesmith.com').status).toBe('AWAITING_DNS');
  });

  it('stays PENDING when Vercel is down, and resumes on the next try', async () => {
    vercel.down = true;
    expect(await attach('vote.janesmith.com')).toMatchObject({ ok: false, status: 502 });
    expect(row('vote.janesmith.com').status).toBe('PENDING');
    vercel.down = false;
    expect(await attach('vote.janesmith.com')).toMatchObject({ ok: true });
    expect(row('vote.janesmith.com').status).toBe('AWAITING_DNS');
  });

  it('BILL-7: counts a domain and its www once against the plan, and refuses past it before calling Vercel', async () => {
    const plan = (customDomains: number) => require('../billing/helpers').starterEntitlements({ limits: { ...require('../billing/helpers').starterEntitlements().limits, customDomains } });
    (entitlements as jest.Mock).mockResolvedValue(plan(1));
    expect(await attach('janesmith.com')).toMatchObject({ ok: true, status: 201 });
    expect(tables.siteDomain).toHaveLength(2);
    // Attaching it again adds nothing, so it is never refused.
    expect(await attach('janesmith.com')).toMatchObject({ ok: true });

    const calls = vercel.calls.length;
    const refused = await attach('vote.janesmith.com');
    expect(refused).toMatchObject({ ok: false, status: 402, billing: { reason: 'plan_limit', upgrade: { limit: 'customDomains', needs: 'growth' } } });
    expect(tables.siteDomain).toHaveLength(2);
    expect(vercel.calls.length).toBe(calls);

    (entitlements as jest.Mock).mockResolvedValue(plan(0));
    expect(await attach('casey.org')).toMatchObject({ ok: false, status: 402, error: 'Your Starter plan doesn’t include custom domains.' });
    (entitlements as jest.Mock).mockResolvedValue(require('../billing/helpers').fakeEntitlements());
  });

  it('answers 503 when custom domains are not configured', async () => {
    expect(await attach('janesmith.com', { cfg: null })).toMatchObject({ ok: false, status: 503 });
  });

  it('records each transition on the domain’s lifecycle job', async () => {
    await attach('vote.janesmith.com');
    const job = tables.opsJob.find((j) => j.kind === 'domain.lifecycle')!;
    expect(job.result.transitions.map((t: any) => `${t.from}>${t.to}`)).toEqual(['PENDING>PENDING', 'PENDING>AWAITING_DNS']);
  });
});

describe('the state machine', () => {
  it('only allows the designed moves', async () => {
    expect(canMove('AWAITING_DNS', 'ACTIVE')).toBe(false);
    expect(canMove('VERIFYING', 'ACTIVE')).toBe(true);
    expect(canMove('REMOVING', 'ACTIVE')).toBe(false);
    await attach('vote.janesmith.com');
    expect(await moveDomain(row('vote.janesmith.com').id, 'ACTIVE', 'skip ahead')).toBe(false);
    expect(row('vote.janesmith.com').status).toBe('AWAITING_DNS');
  });

  it('tells the renderer when a domain starts or stops being served', async () => {
    await attach('vote.janesmith.com');
    const id = row('vote.janesmith.com').id;
    await moveDomain(id, 'VERIFYING', 'found');
    expect(revalidateSite).not.toHaveBeenCalled();
    await moveDomain(id, 'ACTIVE', 'verified');
    expect(row('vote.janesmith.com').activatedAt).toBeInstanceOf(Date);
    expect(revalidateSite).toHaveBeenLastCalledWith({ slug: 'jordan', hostnames: ['vote.janesmith.com'] }, { immediate: true });
  });
});

describe('live updates (PUSH-12)', () => {
  it('a domain going live, its main address moving and its removal reach the platform’s websites list', async () => {
    const { makePrimary } = require('@/lib/domains/serving') as typeof import('@/lib/domains/serving');
    const said = () => mockTracked.mock.calls.filter((c) => c.includes('admin:websites') && c.includes('site:w1:domains')).length;
    await attach('vote.janesmith.com');
    mockTracked.mockClear();
    await goLive('vote.janesmith.com');
    expect(said()).toBe(2);
    mockTracked.mockClear();
    // The fake store can't tell the renderer afterwards (no website relation): the publish comes first.
    await makePrimary('w1', row('vote.janesmith.com').id).catch(() => undefined);
    expect(said()).toBe(1);
    mockTracked.mockClear();
    await remove(row('vote.janesmith.com').id);
    expect(said()).toBeGreaterThanOrEqual(2);
  });
});

describe('the 180-day hold (SEO-45)', () => {
  it('holds a live domain: still attached, no longer the main address, and no records to delete', async () => {
    await attach('vote.janesmith.com');
    await goLive('vote.janesmith.com');
    expect(row('vote.janesmith.com').isPrimary).toBe(true);
    const out = await removeHeld(row('vote.janesmith.com').id);
    expect(out).toMatchObject({ ok: true, status: 200, value: { held: ['vote.janesmith.com'], removed: [], pending: [], recordsToDelete: [] } });
    if (!out.ok) throw new Error('unreachable');
    const r = row('vote.janesmith.com');
    expect(r).toMatchObject({ status: 'RETIRED', isPrimary: false });
    expect(r.retiredAt).toBeInstanceOf(Date);
    expect(new Date(out.value.holdEndsAt!).getTime() - r.retiredAt.getTime()).toBe(180 * 86_400_000);
    expect(vercel.ours.has('vote.janesmith.com')).toBe(true);
    expect(tables.opsJob.filter((j) => j.kind === 'domain.cleanup')).toHaveLength(0);
    // The renderer drops its copies at once, so the redirect starts now.
    expect(revalidateSite).toHaveBeenLastCalledWith({ slug: 'jordan', hostnames: ['vote.janesmith.com'] }, { immediate: true });
    const [view] = await listDomains('w1');
    expect(view.holdEndsAt).toBe(out.value.holdEndsAt);
    expect(view.guidance).toMatch(/redirects to the same page at the site's main address/);
  });

  it('removes at once a domain that never went live, even when a hold is asked for', async () => {
    await attach('vote.janesmith.com');
    const out = await removeHeld(row('vote.janesmith.com').id);
    expect(out).toMatchObject({ ok: true, value: { held: [], removed: ['vote.janesmith.com'] } });
    expect(tables.siteDomain).toHaveLength(0);
  });

  it('releases a held domain on request, and nothing else holds one', async () => {
    await attach('vote.janesmith.com');
    await goLive('vote.janesmith.com');
    await removeHeld(row('vote.janesmith.com').id);
    expect(await removeHeld(row('vote.janesmith.com').id)).toMatchObject({ ok: true, value: { held: ['vote.janesmith.com'] } });
    const out = await remove(row('vote.janesmith.com').id);
    expect(out).toMatchObject({ ok: true, value: { held: [], removed: ['vote.janesmith.com'] } });
    expect(tables.siteDomain).toHaveLength(0);
    expect(vercel.ours.size).toBe(0);
    expect(tables.opsJob.filter((j) => j.kind === 'domain.cleanup')).toHaveLength(1);
  });

  it('connecting a held domain again sends it back to the DNS check', async () => {
    await attach('vote.janesmith.com');
    await goLive('vote.janesmith.com');
    await removeHeld(row('vote.janesmith.com').id);
    expect(await attach('vote.janesmith.com')).toMatchObject({ ok: true });
    expect(row('vote.janesmith.com')).toMatchObject({ status: 'AWAITING_DNS', retiredAt: null });
  });

  it('BILL-7: a held domain brought back counts again, so it cannot be cycled past the plan', async () => {
    const helpers = require('../billing/helpers');
    const plan = helpers.starterEntitlements({ limits: { ...helpers.starterEntitlements().limits, customDomains: 1 } });
    (entitlements as jest.Mock).mockResolvedValue(plan);
    await attach('vote.janesmith.com');
    await goLive('vote.janesmith.com');
    await removeHeld(row('vote.janesmith.com').id); // RETIRED: no longer counts
    expect(await attach('casey.org')).toMatchObject({ ok: true }); // 1 of 1
    expect(await attach('vote.janesmith.com')).toMatchObject({ ok: false, status: 402, billing: { reason: 'plan_limit' } });
    expect(row('vote.janesmith.com')).toMatchObject({ status: 'RETIRED' });
    (entitlements as jest.Mock).mockResolvedValue(helpers.fakeEntitlements());
  });

  it('a held domain can only be released or connected again', () => {
    expect(canMove('ACTIVE', 'RETIRED')).toBe(true);
    expect(canMove('MISCONFIGURED', 'RETIRED')).toBe(true);
    expect(canMove('PENDING', 'RETIRED')).toBe(false);
    expect(canMove('RETIRED', 'ACTIVE')).toBe(false);
    expect(canMove('RETIRED', 'REMOVING')).toBe(true);
    expect(canMove('RETIRED', 'AWAITING_DNS')).toBe(true);
  });
});

describe('removeDomain', () => {
  it('detaches both halves of an apex, deletes them and leaves the records to delete', async () => {
    await attach('janesmith.com');
    const out = await remove(row('www.janesmith.com').id);
    expect(out).toMatchObject({ ok: true, status: 200, value: { removed: ['janesmith.com', 'www.janesmith.com'], pending: [] } });
    expect(tables.siteDomain).toHaveLength(0);
    expect(vercel.ours.size).toBe(0);
    const cleanup = tables.opsJob.filter((j) => j.kind === 'domain.cleanup');
    expect(cleanup.map((j) => j.input.hostname)).toEqual(['janesmith.com', 'www.janesmith.com']);
    expect(cleanup[0].input.records[0]).toMatchObject({ type: 'A', name: '@' });
    expect(cleanup[0].input.organizationId).toBe('o1');
  });

  it('keeps the domain REMOVING (not served) when Vercel cannot be reached', async () => {
    await attach('vote.janesmith.com');
    vercel.down = true;
    const out = await remove(row('vote.janesmith.com').id);
    expect(out).toMatchObject({ ok: true, status: 202, value: { pending: ['vote.janesmith.com'] } });
    expect(row('vote.janesmith.com').status).toBe('REMOVING');
  });

  it('cannot remove another site’s domain', async () => {
    tables.siteDomain.push({ id: 'd_other', websiteId: 'w2', hostname: 'casey.com', status: 'ACTIVE', verification: null });
    expect(await removeHeld('d_other')).toMatchObject({ ok: false, status: 404 });
    expect(await remove('d_other')).toMatchObject({ ok: false, status: 404 });
  });
});
