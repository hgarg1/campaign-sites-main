/**
 * @jest-environment node
 *
 * SEO-45: the first domain to go ACTIVE becomes the main address; it hands
 * over when it stops serving or is removed; staff can make another working
 * domain the main address.
 */
type Row = { id: string; websiteId: string; hostname: string; status: string; isPrimary: boolean; misconfiguredAt: Date | null; activatedAt: Date | null; createdAt: Date };
let rows: Row[] = [];
const matches = (r: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'not' in v) return r[k as keyof Row] !== (v as { not: unknown }).not;
    if (v && typeof v === 'object' && 'notIn' in v) return !(v as { notIn: unknown[] }).notIn.includes(r[k as keyof Row]);
    return r[k as keyof Row] === v;
  });
const db = {
  siteDomain: {
    findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((r) => matches(r, where)).sort((a, b) => (a.activatedAt?.getTime() ?? Infinity) - (b.activatedAt?.getTime() ?? Infinity) || a.createdAt.getTime() - b.createdAt.getTime()),
    ),
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => matches(r, where)) ?? null),
    updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
  },
  website: { findUnique: jest.fn(async () => ({ slug: 'jordan', domains: rows.map((r) => ({ hostname: r.hostname })) })) },
  $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
};
const revalidateSite = jest.fn(async () => true);
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: (...a: unknown[]) => revalidateSite(...(a as [])) }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn(async () => ({ ok: true, website: { id: 'w1' }, userId: 'u1' })) }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn() }));
jest.mock('@/lib/domains/site-domains', () => ({ removeDomain: jest.fn(), listDomains: jest.fn(async () => rows.map((r) => ({ hostname: r.hostname, isPrimary: r.isPrimary }))) }));

import { NextRequest } from 'next/server';
import { ensurePrimary, serves, MISCONFIGURED_GRACE_MS } from '@/lib/domains/serving';
import { PATCH } from '@/app/api/tenant/[orgId]/websites/[websiteId]/domains/[domainId]/route';

const NOW = new Date('2026-12-09T12:00:00Z');
const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const domain = (id: string, over: Partial<Row> = {}): Row => ({ id, websiteId: 'w1', hostname: `${id}.example`, status: 'ACTIVE', isPrimary: false, misconfiguredAt: null, activatedAt: at(10), createdAt: at(20), ...over });
const primaryOf = () => rows.filter((r) => r.isPrimary).map((r) => r.hostname);

beforeEach(() => {
  jest.clearAllMocks();
  rows = [];
});

describe('serves', () => {
  it('ACTIVE serves; MISCONFIGURED serves for 14 days; nothing else does', () => {
    expect(serves({ status: 'ACTIVE' }, NOW)).toBe(true);
    expect(serves({ status: 'MISCONFIGURED', misconfiguredAt: at(13) }, NOW)).toBe(true);
    expect(serves({ status: 'MISCONFIGURED', misconfiguredAt: new Date(NOW.getTime() - MISCONFIGURED_GRACE_MS) }, NOW)).toBe(false);
    expect(serves({ status: 'MISCONFIGURED', misconfiguredAt: null }, NOW)).toBe(false);
    for (const status of ['PENDING', 'AWAITING_DNS', 'VERIFYING', 'CONFLICT', 'REMOVING', 'RETIRED']) expect(serves({ status }, NOW)).toBe(false);
  });
});

describe('ensurePrimary', () => {
  it('keeps a serving primary and drops nothing', async () => {
    rows = [domain('a', { isPrimary: true }), domain('b', { activatedAt: at(30) })];
    expect(await ensurePrimary('w1', NOW)).toBe('a.example');
    expect(revalidateSite).not.toHaveBeenCalled();
  });

  it('the first domain to go ACTIVE takes over from one still being set up', async () => {
    rows = [domain('apex', { isPrimary: true, status: 'AWAITING_DNS', activatedAt: null }), domain('www', { activatedAt: at(1) })];
    expect(await ensurePrimary('w1', NOW)).toBe('www.example');
    expect(primaryOf()).toEqual(['www.example']);
    expect(revalidateSite).toHaveBeenCalledWith({ slug: 'jordan', hostnames: ['apex.example', 'www.example'] }, { immediate: true });
  });

  it('a removed primary hands over to the domain that went ACTIVE first', async () => {
    rows = [domain('old', { isPrimary: true, status: 'REMOVING' }), domain('late', { activatedAt: at(2) }), domain('early', { activatedAt: at(5) })];
    expect(await ensurePrimary('w1', NOW)).toBe('early.example');
    expect(primaryOf()).toEqual(['early.example']);
  });

  it('a primary that has failed for 14 days hands over; one that failed recently stays', async () => {
    rows = [domain('a', { isPrimary: true, status: 'MISCONFIGURED', misconfiguredAt: at(3) }), domain('b')];
    expect(await ensurePrimary('w1', NOW)).toBe('a.example');
    rows[0].misconfiguredAt = at(15);
    expect(await ensurePrimary('w1', NOW)).toBe('b.example');
  });

  it('with nothing serving, a pending primary keeps its flag', async () => {
    rows = [domain('a', { isPrimary: true, status: 'AWAITING_DNS', activatedAt: null })];
    expect(await ensurePrimary('w1', NOW)).toBe('a.example');
    expect(db.siteDomain.updateMany).not.toHaveBeenCalled();
  });
});

describe('Make main address', () => {
  const patch = (id: string, body: unknown) =>
    PATCH(new NextRequest('https://web.test/x', { method: 'PATCH', body: JSON.stringify(body) }), { params: { orgId: 'o1', websiteId: 'w1', domainId: id } });

  it('moves the main address to a working domain only', async () => {
    rows = [domain('a', { isPrimary: true }), domain('b'), domain('c', { status: 'AWAITING_DNS' })];
    expect((await patch('b', { primary: true })).status).toBe(200);
    expect(primaryOf()).toEqual(['b.example']);
    expect((await patch('c', { primary: true })).status).toBe(409);
    expect((await patch('zzz', { primary: true })).status).toBe(404);
    expect((await patch('b', { primary: 'yes' })).status).toBe(400);
    expect(primaryOf()).toEqual(['b.example']);
  });
});
