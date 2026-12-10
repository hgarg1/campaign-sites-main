/**
 * Test doubles for the custom domain modules (PW-303/304): a small in-memory
 * database answering the queries they make, and a fake Vercel REST API.
 * Used through jest.mock factories, which `require` this file.
 */
type Row = Record<string, any>;

export const tables: Record<string, Row[]> = { siteDomain: [], opsJob: [], website: [], domainConnectEvent: [] };
let seq = 0;

function cond(value: any, c: any): boolean {
  if (c === null) return value === null || value === undefined;
  if (c && typeof c === 'object' && !(c instanceof Date)) {
    if ('in' in c) return (c.in as unknown[]).includes(value);
    if ('notIn' in c) return !(c.notIn as unknown[]).includes(value);
    if ('lt' in c) return value instanceof Date && value.getTime() < c.lt.getTime();
    if ('lte' in c) return value instanceof Date && value.getTime() <= c.lte.getTime();
    if ('gt' in c) return value instanceof Date && value.getTime() > c.gt.getTime();
    if ('not' in c) return !cond(value, c.not);
    return true;
  }
  return value === c;
}
export function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, v]) => (k === 'OR' ? (v as Row[]).some((w) => matches(row, w)) : cond(row[k], v)));
}
/** A copy, with the site attached the way `select: { website: … }` gives it. */
function pick(row: Row): Row {
  const out = { ...row };
  if ('websiteId' in row) out.website = tables.website.find((w) => w.id === row.websiteId) ?? null;
  return out;
}

function table(name: string) {
  const rows = () => tables[name];
  return {
    findMany: jest.fn(async ({ where, take }: Row = {}) => rows().filter((r) => matches(r, where)).slice(0, take ?? Infinity).map(pick)),
    findFirst: jest.fn(async ({ where }: Row = {}) => {
      const r = rows().find((x) => matches(x, where));
      return r ? pick(r) : null;
    }),
    findUnique: jest.fn(async ({ where }: Row) => {
      const r = rows().find((x) => matches(x, where));
      return r ? pick(r) : null;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: Row) => {
      const r = rows().find((x) => matches(x, where));
      if (!r) throw new Error('not found');
      return pick(r);
    }),
    count: jest.fn(async ({ where }: Row = {}) => rows().filter((r) => matches(r, where)).length),
    create: jest.fn(async ({ data }: Row) => {
      if (name === 'siteDomain' && rows().some((r) => r.hostname === data.hostname)) throw Object.assign(new Error('unique'), { code: 'P2002' });
      const row = { id: `${name}_${++seq}`, status: 'PENDING', isPrimary: false, lastCheckedAt: null, activatedAt: null, createdAt: new Date(), updatedAt: new Date(), ...data };
      rows().push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: Row) => {
      const r = rows().find((x) => matches(x, where));
      Object.assign(r!, data, { updatedAt: new Date() });
      return r;
    }),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const hit = rows().filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data, { updatedAt: new Date() }));
      return { count: hit.length };
    }),
    deleteMany: jest.fn(async ({ where }: Row) => {
      const before = rows().length;
      tables[name] = rows().filter((r) => !matches(r, where));
      return { count: before - tables[name].length };
    }),
  };
}

export const memoryDb = {
  siteDomain: table('siteDomain'),
  opsJob: table('opsJob'),
  website: table('website'),
  domainConnectEvent: table('domainConnectEvent'),
  $transaction: jest.fn(async (ops: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)) =>
    typeof ops === 'function' ? ops(memoryDb) : Promise.all(ops),
  ),
  // BILL-7: the org's limits lock, and its custom-domain count (lib/billing/gates countCustomDomains):
  // each main address once, nothing being removed or retired.
  $executeRaw: jest.fn(async () => 1),
  $queryRaw: jest.fn(async (_sql: TemplateStringsArray, organizationId: string) => {
    const sites = new Set(tables.website.filter((w) => w.organizationId === organizationId).map((w) => w.id));
    const n = tables.siteDomain.filter((d) => {
      const v = d.verification as { redirectTo?: unknown } | null;
      return sites.has(d.websiteId as string) && !['RETIRED', 'REMOVING'].includes(d.status as string) && !(v && v.redirectTo);
    }).length;
    return [{ n }];
  }),
  billingPlan: { findMany: jest.fn(async () => require('../../billing/helpers').SEEDED_PLAN_ROWS) },
};

export function resetTables(): void {
  tables.siteDomain = [];
  tables.opsJob = [];
  tables.domainConnectEvent = [];
  tables.website = [
    { id: 'w1', slug: 'jordan', name: 'Jordan for Senate', organizationId: 'o1' },
    { id: 'w2', slug: 'casey', name: 'Casey for Council', organizationId: 'o2' },
  ];
}

export const row = (hostname: string) => tables.siteDomain.find((r) => r.hostname === hostname)!;

// ─── Fake Vercel ───────────────────────────────────────────────────────────────

export const vercelCfg = { token: 'tok', teamId: 'team_1', project: 'renderer' };

export interface FakeVercel {
  ours: Map<string, { redirect: string | null; verified: boolean; verification?: unknown[] }>;
  elsewhere: Set<string>;
  /** Names whose DNS points at us. */
  configured: Set<string>;
  /** Names whose TXT challenge would pass if Vercel were asked to verify. */
  txtPresent: Set<string>;
  ip: string;
  cname: string;
  down: boolean;
  calls: Array<{ method: string; url: URL; body?: any }>;
}

export const vercel: FakeVercel = { ours: new Map(), elsewhere: new Set(), configured: new Set(), txtPresent: new Set(), ip: '', cname: '', down: false, calls: [] };

export function resetVercel(): void {
  Object.assign(vercel, {
    ours: new Map(),
    elsewhere: new Set(),
    configured: new Set(),
    txtPresent: new Set(),
    ip: '203.0.113.7',
    cname: 'abc123.vercel-dns-017.com',
    down: false,
    calls: [],
  });
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

export const vercelFetch = jest.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  vercel.calls.push({ method, url, body });
  if (vercel.down) return json(503, { error: { code: 'unavailable', message: 'down' } });
  const path = url.pathname;
  let m: RegExpMatchArray | null;
  const view = (name: string) => {
    const d = vercel.ours.get(name)!;
    return { name, apexName: name, verified: d.verified, redirect: d.redirect, verification: d.verified ? undefined : d.verification };
  };
  if (method === 'POST' && path === '/v10/projects/renderer/domains') {
    if (vercel.elsewhere.has(body.name)) return json(409, { error: { code: 'domain_already_in_use', message: 'in use' } });
    if (vercel.ours.has(body.name)) return json(409, { error: { code: 'domain_already_exists', message: 'exists' } });
    const challenged = body.name.startsWith('taken-');
    const verification = challenged ? [{ type: 'TXT', domain: `_vercel.${body.name}`, value: 'vc-domain-verify=abc', reason: 'pending' }] : undefined;
    vercel.ours.set(body.name, { redirect: body.redirect ?? null, verified: !challenged, verification });
    return json(200, view(body.name));
  }
  if ((m = path.match(/^\/v9\/projects\/renderer\/domains\/([^/]+)\/verify$/)) && method === 'POST') {
    const name = decodeURIComponent(m[1]);
    const d = vercel.ours.get(name);
    if (!d) return json(404, { error: { code: 'not_found' } });
    if (vercel.txtPresent.has(name)) d.verified = true;
    return d.verified ? json(200, view(name)) : json(400, { error: { code: 'missing_txt_record', message: 'not yet' } });
  }
  if ((m = path.match(/^\/v9\/projects\/renderer\/domains\/([^/]+)$/))) {
    const name = decodeURIComponent(m[1]);
    if (method === 'GET') return vercel.ours.has(name) ? json(200, view(name)) : json(404, { error: { code: 'not_found' } });
    if (method === 'DELETE') return vercel.ours.delete(name) ? json(200, {}) : json(404, { error: { code: 'not_found' } });
  }
  if ((m = path.match(/^\/v6\/domains\/([^/]+)\/config$/))) {
    const name = decodeURIComponent(m[1]);
    return json(200, {
      misconfigured: !vercel.configured.has(name),
      recommendedIPv4: [{ rank: 2, value: ['198.51.100.9'] }, { rank: 1, value: [vercel.ip, '203.0.113.8'] }],
      recommendedCNAME: [{ rank: 1, value: `${vercel.cname}.` }],
    });
  }
  return json(404, { error: { code: 'unexpected', message: `${method} ${path}` } });
}) as unknown as typeof fetch;
