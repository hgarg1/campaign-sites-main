/**
 * @jest-environment node
 *
 * PW-303: connecting a custom domain. Names are normalized and split with the
 * Public Suffix List; an apex comes with its www; one site per host,
 * platform-wide; DNS values come from Vercel's config for the renderer
 * project; a 409 from Vercel is a CONFLICT with guidance; removal detaches
 * and leaves a cleanup job with the records to delete.
 */

// ─── A small in-memory database for the queries these modules make ─────────────
type Row = Record<string, any>;
const tables: Record<string, Row[]> = { siteDomain: [], opsJob: [], website: [] };
let seq = 0;
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'in' in v) return (v.in as unknown[]).includes(row[k]);
    return row[k] === v;
  });
const pick = (row: Row) => ({ ...row });
function table(name: string) {
  const rows = () => tables[name];
  return {
    findMany: jest.fn(async ({ where }: Row = {}) => rows().filter((r) => matches(r, where)).map(pick)),
    findFirst: jest.fn(async ({ where }: Row = {}) => { const r = rows().find((x) => matches(x, where)); return r ? pick(r) : null; }),
    findUnique: jest.fn(async ({ where }: Row) => { const r = rows().find((x) => matches(x, where)); return r ? pick(r) : null; }),
    findUniqueOrThrow: jest.fn(async ({ where }: Row) => {
      const r = rows().find((x) => matches(x, where));
      if (!r) throw new Error('not found');
      return pick(r);
    }),
    count: jest.fn(async ({ where }: Row = {}) => rows().filter((r) => matches(r, where)).length),
    create: jest.fn(async ({ data }: Row) => {
      if (name === 'siteDomain' && rows().some((r) => r.hostname === data.hostname)) throw Object.assign(new Error('unique'), { code: 'P2002' });
      const row = { id: `${name}_${++seq}`, status: 'PENDING', isPrimary: false, lastCheckedAt: null, activatedAt: null, createdAt: new Date(), ...data };
      rows().push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: Row) => {
      const r = rows().find((x) => matches(x, where));
      Object.assign(r!, data);
      return r;
    }),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const hit = rows().filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
    deleteMany: jest.fn(async ({ where }: Row) => {
      const before = rows().length;
      tables[name] = rows().filter((r) => !matches(r, where));
      return { count: before - tables[name].length };
    }),
  };
}
const db = {
  siteDomain: table('siteDomain'),
  opsJob: table('opsJob'),
  website: table('website'),
  $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: jest.fn(async () => true) }));

import { revalidateSite } from '@campaignsites/provisioning-core';
import { parseHostname } from '@/lib/domains/hostnames';
import { attachDomain, canMove, listDomains, moveDomain, removeDomain } from '@/lib/domains/site-domains';
import { recommended, vercelDomainsConfig } from '@/lib/domains/vercel-domains';

// ─── A fake Vercel API ─────────────────────────────────────────────────────────
const cfg = { token: 'tok', teamId: 'team_1', project: 'renderer' };
interface FakeVercel {
  ours: Map<string, { redirect: string | null; verification?: unknown[] }>;
  elsewhere: Set<string>;
  down: boolean;
  calls: Array<{ method: string; url: URL; body?: any }>;
}
let vercel: FakeVercel;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const fetchFn = jest.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  vercel.calls.push({ method, url, body });
  if (vercel.down) return json(503, { error: { code: 'unavailable', message: 'down' } });
  const path = url.pathname;
  let m: RegExpMatchArray | null;
  if (method === 'POST' && path === '/v10/projects/renderer/domains') {
    if (vercel.elsewhere.has(body.name)) return json(409, { error: { code: 'domain_already_in_use', message: 'in use' } });
    if (vercel.ours.has(body.name)) return json(409, { error: { code: 'domain_already_exists', message: 'exists' } });
    const verification = body.name.startsWith('taken-') ? [{ type: 'TXT', domain: `_vercel.${body.name}`, value: 'vc-domain-verify=abc', reason: 'pending' }] : undefined;
    vercel.ours.set(body.name, { redirect: body.redirect ?? null, verification });
    return json(200, { name: body.name, apexName: body.name, verified: !verification, redirect: body.redirect ?? null, verification });
  }
  if ((m = path.match(/^\/v9\/projects\/renderer\/domains\/([^/]+)$/))) {
    const name = decodeURIComponent(m[1]);
    if (method === 'GET') return vercel.ours.has(name) ? json(200, { name, apexName: name, verified: true }) : json(404, { error: { code: 'not_found' } });
    if (method === 'DELETE') return vercel.ours.delete(name) ? json(200, {}) : json(404, { error: { code: 'not_found' } });
  }
  if ((m = path.match(/^\/v6\/domains\/([^/]+)\/config$/))) {
    return json(200, {
      misconfigured: true,
      recommendedIPv4: [{ rank: 2, value: ['198.51.100.9'] }, { rank: 1, value: ['203.0.113.7', '203.0.113.8'] }],
      recommendedCNAME: [{ rank: 1, value: 'abc123.vercel-dns-017.com.' }],
    });
  }
  return json(404, { error: { code: 'unexpected', message: `${method} ${path}` } });
}) as unknown as typeof fetch;

const site = { id: 'w1' };
const attach = (name: string, opts: { cfg?: typeof cfg | null } = {}) => attachDomain(site, name, { cfg: opts.cfg === undefined ? cfg : opts.cfg, fetchFn });
const remove = (id: string) => removeDomain(site, id, { cfg, fetchFn });
const row = (hostname: string) => tables.siteDomain.find((r) => r.hostname === hostname)!;

beforeEach(() => {
  jest.clearAllMocks();
  tables.siteDomain = [];
  tables.opsJob = [];
  tables.website = [{ id: 'w1', slug: 'jordan', organizationId: 'o1' }, { id: 'w2', slug: 'casey', organizationId: 'o2' }];
  vercel = { ours: new Map(), elsewhere: new Set(), down: false, calls: [] };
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
    expect(await remove('d_other')).toMatchObject({ ok: false, status: 404 });
  });
});
