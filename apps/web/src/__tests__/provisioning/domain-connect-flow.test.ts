/**
 * @jest-environment node
 *
 * PW-313: "Connect automatically". Discovery reads the provider from the
 * tenant's own DNS, so it refuses anything but https to a public host, and
 * any failure falls back to the manual guide. The apply URL carries the
 * records Vercel recommends now, plus the `_vercel` challenge when one is
 * pending. The provider's redirect back activates nothing: a forged or
 * stateless callback can at most start the verification poll for a domain
 * the signed-in user may edit.
 */
import { generateKeyPairSync } from 'node:crypto';
import { NextRequest } from 'next/server';

jest.mock('@/lib/database', () => ({ prisma: require('./helpers/domain-fakes').memoryDb }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
// BILL-7: attaching a domain checks the plan's custom domains; this org is on Legacy (unlimited).
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  entitlements: jest.fn(async () => require('../billing/helpers').fakeEntitlements()),
}));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn(async () => true) }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/lib/domains/verify-start', () => ({ startDomainVerification: jest.fn(async () => true) }));

import { authorizeWebsiteRequest } from '@/lib/website-access';
import { startDomainVerification } from '@/lib/domains/verify-start';
import { attachDomain } from '@/lib/domains/site-domains';
import {
  clearDiscoveryCache,
  discover,
  domainConnectStats,
  handleCallback,
  hashState,
  isPrivateAddress,
  startConnect,
  type DiscoveryDeps,
} from '@/lib/domains/domain-connect-flow';
import { POST as callbackRoute } from '@/app/api/domains/connect/callback/route';
import { memoryDb, resetTables, resetVercel, row, tables, vercel, vercelCfg as cfg, vercelFetch } from './helpers/domain-fakes';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const authorize = authorizeWebsiteRequest as jest.Mock;
const startPoll = startDomainVerification as jest.Mock;

// ─── A fake DNS provider ─────────────────────────────────────────────────────

interface Provider {
  txt: Record<string, string[]>;
  settings: Record<string, unknown> | null;
  templateStatus: number;
  privateHosts: Set<string>;
  fetched: string[];
}
let dns: Provider;

function deps(): DiscoveryDeps {
  return {
    txt: async (name) => dns.txt[name] ?? [],
    isPublicHost: async (host) => !dns.privateHosts.has(host) && !/^\d+\.\d+\.\d+\.\d+$/.test(host),
    fetchFn: (async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      dns.fetched.push(url.href);
      if (url.pathname.endsWith('/settings')) {
        return dns.settings ? new Response(JSON.stringify(dns.settings), { status: 200 }) : new Response('nope', { status: 404 });
      }
      if (url.pathname.includes('/v2/domainTemplates/providers/campaign-sites.com/services/')) return new Response('{}', { status: dns.templateStatus });
      return new Response('unexpected', { status: 500 });
    }) as unknown as typeof fetch,
  };
}

const SETTINGS = {
  providerId: 'exampledns.com',
  providerName: 'ExampleDNS',
  providerDisplayName: 'Example DNS',
  urlSyncUX: 'https://dcc.exampledns.com/manage',
  urlAPI: 'https://api.exampledns.com/api',
  width: 600,
  height: 700,
};

beforeEach(() => {
  jest.clearAllMocks();
  resetTables();
  resetVercel();
  clearDiscoveryCache();
  dns = {
    txt: {
      '_domainconnect.janesmith.com': ['api.exampledns.com'],
      '_domainconnect.taken-janesmith.com': ['api.exampledns.com'],
    },
    settings: { ...SETTINGS },
    templateStatus: 200,
    privateHosts: new Set(),
    fetched: [],
  };
  authorize.mockResolvedValue({ ok: true });
});

describe('discovery', () => {
  it('finds a provider that has onboarded our template', async () => {
    const found = await discover('janesmith.com', 'website', deps());
    expect(found).toEqual({ supported: true, providerId: 'exampledns.com', providerName: 'Example DNS', urlSyncUX: 'https://dcc.exampledns.com/manage', width: 600, height: 700 });
    expect(dns.fetched).toEqual([
      'https://api.exampledns.com/v2/janesmith.com/settings',
      'https://api.exampledns.com/api/v2/domainTemplates/providers/campaign-sites.com/services/website',
    ]);
  });

  it('falls back to the manual guide: no record, no settings, template not onboarded, no sync flow', async () => {
    expect(await discover('nodc.com', 'website', deps())).toMatchObject({ supported: false, reason: 'no _domainconnect record' });

    dns.settings = null;
    expect(await discover('janesmith.com', 'website', deps())).toMatchObject({ supported: false, reason: 'settings answered 404' });

    clearDiscoveryCache();
    dns.settings = { ...SETTINGS };
    dns.templateStatus = 404;
    expect(await discover('janesmith.com', 'website', deps())).toMatchObject({ supported: false, providerId: 'exampledns.com', reason: 'template not onboarded (404)' });

    clearDiscoveryCache();
    dns.settings = { ...SETTINGS, urlSyncUX: undefined };
    expect(await discover('janesmith.com', 'website', deps())).toMatchObject({ supported: false, reason: 'no synchronous flow' });
  });

  it('never fetches from an IP, a private host, plain http, a port or credentials', async () => {
    for (const host of ['10.0.0.5', '169.254.169.254', 'internal.corp.example']) {
      clearDiscoveryCache();
      dns.privateHosts = new Set(['internal.corp.example']);
      dns.txt['_domainconnect.janesmith.com'] = [host];
      dns.fetched = [];
      expect(await discover('janesmith.com', 'website', deps())).toMatchObject({ supported: false, reason: 'unsafe or invalid provider host' });
      expect(dns.fetched).toEqual([]);
    }

    dns.txt['_domainconnect.janesmith.com'] = ['api.exampledns.com'];
    for (const bad of ['http://dcc.exampledns.com/manage', 'https://dcc.exampledns.com:8443/manage', 'https://u:p@dcc.exampledns.com/manage', 'https://10.0.0.5/manage']) {
      clearDiscoveryCache();
      dns.settings = { ...SETTINGS, urlSyncUX: bad };
      expect(await discover('janesmith.com', 'website', deps())).toMatchObject({ supported: false, reason: 'no synchronous flow' });
    }
  });

  it('treats private, loopback, link-local and mapped addresses as private', () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    for (const ip of ['1.1.1.1', '203.0.113.7', '172.32.0.1', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false);
  });

  it('caches a found provider for 15 minutes and a miss for 5', async () => {
    const t = 1_000_000;
    await discover('janesmith.com', 'website', deps(), t);
    await discover('janesmith.com', 'website', deps(), t + 14 * 60_000);
    expect(dns.fetched).toHaveLength(2);
    await discover('janesmith.com', 'website', deps(), t + 16 * 60_000);
    expect(dns.fetched).toHaveLength(4);

    dns.templateStatus = 404;
    await discover('janesmith.com', 'website-subdomain', deps(), t);
    await discover('janesmith.com', 'website-subdomain', deps(), t + 4 * 60_000);
    expect(dns.fetched).toHaveLength(6);
    await discover('janesmith.com', 'website-subdomain', deps(), t + 6 * 60_000);
    expect(dns.fetched).toHaveLength(8);
  });
});

// ─── Connecting ──────────────────────────────────────────────────────────────

async function attached(name: string) {
  await attachDomain({ id: 'w1', organizationId: 'o1' }, name, { cfg, fetchFn: vercelFetch });
  return row(name).id as string;
}
const connect = (id: string, extra: Partial<Parameters<typeof startConnect>[2]> = {}) =>
  startConnect('w1', id, { deps: deps(), cfg, fetchFn: vercelFetch, privateKey, ...extra });
const params = (url: string) => new URL(url).searchParams;

describe('starting a connection', () => {
  it('an apex signs the website template with the records Vercel recommends now, for the apex and www together', async () => {
    const id = await attached('janesmith.com');
    const res = await connect(id);
    expect(res).toMatchObject({ ok: true, value: { width: 600, height: 700, providerName: 'Example DNS' } });
    const url = res.ok ? res.value.url : '';
    expect(url.startsWith('https://dcc.exampledns.com/manage/v2/domainTemplates/providers/campaign-sites.com/services/website/apply?')).toBe(true);
    const q = params(url);
    expect(q.get('domain')).toBe('janesmith.com');
    expect(q.get('host')).toBeNull();
    expect(q.get('ip')).toBe('203.0.113.7');
    expect(q.get('target')).toBe('abc123.vercel-dns-017.com');
    expect(q.get('groupId')).toBe('apex');
    expect(q.get('redirect_uri')).toBe(`https://campaign-sites.com/domains/connect/callback?domainId=${id}`);
    expect(q.get('key')).toBe('_dcpubkeyv1');
    expect(url.split('&').pop()).toMatch(/^sig=/);

    const state = q.get('state')!;
    for (const name of ['janesmith.com', 'www.janesmith.com']) {
      expect(row(name)).toMatchObject({ connectMethod: 'DOMAIN_CONNECT', connectStateHash: hashState(state) });
      expect(row(name).verification.connect).toMatchObject({ providerId: 'exampledns.com', providerName: 'Example DNS' });
    }
    expect(row('www.janesmith.com').verification.records.find((r: { type: string }) => r.type === 'CNAME').value).toBe('abc123.vercel-dns-017.com');
    expect(tables.domainConnectEvent.map((e) => e.event)).toEqual(['apply_started']);
  });

  it('refreshes the records when Vercel has moved on, so it doubles as Reconnect', async () => {
    const id = await attached('janesmith.com');
    const before = row('janesmith.com').verification.records.find((r: { type: string }) => r.type === 'A').value;
    vercel.ip = '203.0.113.99';
    const res = await connect(id);
    expect(res.ok && params(res.value.url).get('ip')).toBe('203.0.113.99');
    expect(before).not.toBe('203.0.113.99');
    expect(row('janesmith.com').verification.records.find((r: { type: string }) => r.type === 'A').value).toBe('203.0.113.99');
  });

  it('puts a pending ownership challenge in the same consent through the verify group', async () => {
    const id = await attached('taken-janesmith.com');
    const res = await connect(id);
    const q = params(res.ok ? res.value.url : 'https://x/');
    expect(q.get('groupId')).toBe('apex,verify');
    expect(q.get('vercelverify')).toBe('vc-domain-verify=abc');
  });

  it('a subdomain uses the subdomain template with its host, and no groups', async () => {
    const id = await attached('vote.janesmith.com');
    const res = await connect(id);
    expect(res.ok).toBe(true);
    const url = res.ok ? res.value.url : '';
    expect(url).toContain('/services/website-subdomain/apply?');
    const q = params(url);
    expect(q.get('host')).toBe('vote');
    expect(q.get('target')).toBe('abc123.vercel-dns-017.com');
    expect(q.get('groupId')).toBeNull();
    expect(q.get('ip')).toBeNull();
  });

  it('says to use the records instead when the server is not set up or the provider does not support it', async () => {
    const id = await attached('janesmith.com');
    expect(await connect(id, { privateKey: null })).toMatchObject({ ok: false, status: 503 });
    expect(await connect(id, { cfg: null })).toMatchObject({ ok: false, status: 503 });

    dns.templateStatus = 404;
    expect(await connect(id)).toMatchObject({ ok: false, status: 409 });
    expect(row('janesmith.com').connectMethod).not.toBe('DOMAIN_CONNECT');
    expect(tables.domainConnectEvent.map((e) => [e.provider, e.event])).toEqual([['exampledns.com', 'unsupported']]);
  });

  it('only for this site’s own domains, and not while being removed', async () => {
    const id = await attached('janesmith.com');
    expect(await startConnect('w2', id, { deps: deps(), cfg, fetchFn: vercelFetch, privateKey })).toMatchObject({ ok: false, status: 404 });
    row('janesmith.com').status = 'REMOVING';
    expect(await connect(id)).toMatchObject({ ok: false, status: 409 });
  });
});

// ─── The return from the provider ────────────────────────────────────────────

describe('the callback', () => {
  async function connected(name = 'janesmith.com') {
    const id = await attached(name);
    const res = await connect(id);
    return { id, state: res.ok ? params(res.value.url).get('state')! : '' };
  }

  it('with our state: starts the poll and activates nothing', async () => {
    const { id, state } = await connected();
    const status = row('janesmith.com').status;
    const out = await handleCallback(id, { state }, startPoll);
    expect(out).toMatchObject({ status: 'checking', stateMatched: true, pollStarted: true });
    expect(startPoll).toHaveBeenCalledWith(id);
    expect(row('janesmith.com').status).toBe(status);
    expect(row('janesmith.com').status).not.toBe('ACTIVE');
  });

  it('without state (Cloudflare) or with a forged one: the same poll, still nothing activated, and noted', async () => {
    const { id } = await connected();
    for (const state of [null, 'forged']) {
      const out = await handleCallback(id, { state }, startPoll);
      expect(out).toMatchObject({ status: 'checking', stateMatched: false, pollStarted: true });
      expect(row('janesmith.com').status).not.toBe('ACTIVE');
    }
    expect(tables.domainConnectEvent.filter((e) => e.event === 'applied').map((e) => e.detail)).toEqual(['state missing or not ours', 'state missing or not ours']);
  });

  it('a cancel or a provider error is recorded and starts nothing', async () => {
    const { id } = await connected();
    expect(await handleCallback(id, { error: 'access_denied' }, startPoll)).toMatchObject({ status: 'cancelled', pollStarted: false });
    expect(await handleCallback(id, { error: 'server_error', errorDescription: 'zone locked' }, startPoll)).toMatchObject({ status: 'error', pollStarted: false });
    expect(startPoll).not.toHaveBeenCalled();
    expect(tables.domainConnectEvent.map((e) => e.event)).toEqual(['apply_started', 'cancelled', 'error']);
  });

  it('a live domain is left alone', async () => {
    const { id } = await connected();
    row('janesmith.com').status = 'ACTIVE';
    expect(await handleCallback(id, {}, startPoll)).toMatchObject({ status: 'checking', pollStarted: false, message: 'janesmith.com is live.' });
    expect(startPoll).not.toHaveBeenCalled();
  });

  it('the route checks the signed-in user may edit the domain’s own site before anything else', async () => {
    const { id } = await connected();
    const post = (body: unknown) => callbackRoute(new NextRequest('https://campaign-sites.com/api/domains/connect/callback', { method: 'POST', body: JSON.stringify(body) }));

    authorize.mockResolvedValueOnce({ ok: false, response: new Response('{}', { status: 403 }) });
    expect((await post({ domainId: id })).status).toBe(403);
    expect(authorize).toHaveBeenCalledWith({ orgId: 'o1', websiteId: 'w1', permission: { resource: 'websites', action: 'update' } });
    expect(startPoll).not.toHaveBeenCalled();

    expect((await post({ domainId: 'nope' })).status).toBe(404);
    expect((await post({})).status).toBe(400);

    const ok = await post({ domainId: id, state: 'forged' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: 'checking', stateMatched: false, pollStarted: true, orgId: 'o1', websiteId: 'w1' });
    expect(row('janesmith.com').status).not.toBe('ACTIVE');
  });
});

describe('admin stats', () => {
  it('counts each provider’s outcomes; success is live domains per attempt', async () => {
    const rows = [
      ['exampledns.com', 'discovered', 4],
      ['exampledns.com', 'apply_started', 4],
      ['exampledns.com', 'applied', 3],
      ['exampledns.com', 'verified', 3],
      ['exampledns.com', 'cancelled', 1],
      ['other.net', 'unsupported', 2],
    ] as const;
    (memoryDb as unknown as Record<string, unknown>).domainConnectEvent = {
      ...memoryDb.domainConnectEvent,
      groupBy: jest.fn(async () => rows.map(([provider, event, n]) => ({ provider, event, _count: { _all: n } }))),
    };
    const stats = await domainConnectStats();
    expect(stats).toEqual([
      { provider: 'exampledns.com', discovered: 4, unsupported: 0, started: 4, applied: 3, cancelled: 1, errors: 0, verified: 3, successRate: 0.75 },
      { provider: 'other.net', discovered: 0, unsupported: 2, started: 0, applied: 0, cancelled: 0, errors: 0, verified: 0, successRate: null },
    ]);
  });
});
