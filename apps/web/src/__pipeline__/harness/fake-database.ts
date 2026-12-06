/**
 * PW-213: an in-memory stand-in for the shared Prisma client, enough of it for
 * the provisioning pipeline: the delegate methods the pipeline calls, `select`
 * and `include` with relations, the filters it uses (in, not, comparisons,
 * JSON paths, compound unique keys), unique constraints that fail with P2002
 * as Postgres would, `$transaction` in both forms, and the one raw statement
 * the gateway runs (adding a call's cost to its stage row).
 *
 * The vitest config aliases `@campaignsites/database` here, so the packages
 * and the app share this client. Each call is synchronous between reading
 * and writing, so one conditional update is atomic, as one UPDATE is.
 */
import { Prisma } from '@prisma/client';

export { Prisma };

type Row = Record<string, any>;
type Where = Record<string, any>;

interface Relation {
  model: string;
  /** This row's field ... */
  local: string;
  /** ... equals that field of the related rows. */
  foreign: string;
  many: boolean;
}

const RELATIONS: Record<string, Record<string, Relation>> = {
  website: {
    pages: { model: 'page', local: 'id', foreign: 'websiteId', many: true },
    assets: { model: 'siteAsset', local: 'id', foreign: 'websiteId', many: true },
    releases: { model: 'siteRelease', local: 'id', foreign: 'websiteId', many: true },
    buildJobs: { model: 'buildJob', local: 'id', foreign: 'websiteId', many: true },
    domains: { model: 'siteDomain', local: 'id', foreign: 'websiteId', many: true },
    integrations: { model: 'integration', local: 'id', foreign: 'websiteId', many: true },
    organization: { model: 'organization', local: 'organizationId', foreign: 'id', many: false },
  },
  organization: {
    members: { model: 'organizationMember', local: 'id', foreign: 'organizationId', many: true },
    websites: { model: 'website', local: 'id', foreign: 'organizationId', many: true },
  },
  organizationMember: {
    user: { model: 'user', local: 'userId', foreign: 'id', many: false },
    organization: { model: 'organization', local: 'organizationId', foreign: 'id', many: false },
    customRole: { model: 'orgCustomRole', local: 'customRoleId', foreign: 'id', many: false },
  },
  siteRelease: {
    website: { model: 'website', local: 'websiteId', foreign: 'id', many: false },
    approval: { model: 'releaseApproval', local: 'id', foreign: 'releaseId', many: false },
  },
  releaseApproval: { release: { model: 'siteRelease', local: 'releaseId', foreign: 'id', many: false } },
  buildJob: {
    website: { model: 'website', local: 'websiteId', foreign: 'id', many: false },
    llmLogs: { model: 'lLMLog', local: 'id', foreign: 'buildJobId', many: true },
  },
  lLMLog: { buildJob: { model: 'buildJob', local: 'buildJobId', foreign: 'id', many: false } },
};

/** Unique constraints: the single fields and the compound keys (by Prisma's `a_b` name). */
const UNIQUE: Record<string, string[][]> = {
  website: [['slug']],
  page: [['websiteId', 'path']],
  siteRelease: [['websiteId', 'specHash'], ['id', 'websiteId']],
  releaseApproval: [['releaseId'], ['token']],
  organizationMember: [['organizationId', 'userId']],
  systemConfig: [['key']],
  emailTemplate: [['name']],
};

/** Schema defaults the pipeline reads back. */
const DEFAULTS: Record<string, Row> = {
  website: { status: 'DRAFT', liveReleaseId: null, activeRunId: null, publishedAt: null, electionDate: null, archivedAt: null, mode: 'NORMAL' },
  siteRelease: { status: 'READY', verification: null, verifiedAt: null, runId: null, approvedBy: null, approvedAt: null, publishedAt: null },
  releaseApproval: { status: 'PENDING', remindedAt: null, decidedBy: null, decidedAt: null, note: null },
  buildJob: { status: 'PENDING', input: null, output: null, error: null, startedAt: null, completedAt: null, runId: null, attempt: 1, costUsd: null, releaseId: null },
  notification: { read: false },
};

const tables = new Map<string, Map<string, Row>>();
let seq = 0;
let clock = Date.parse('2026-12-05T12:00:00Z');

function table(model: string): Map<string, Row> {
  let t = tables.get(model);
  if (!t) tables.set(model, (t = new Map()));
  return t;
}

/** Strictly increasing timestamps, so ordering by createdAt is the order rows were written. */
function tick(): Date {
  clock += 1000;
  return new Date(clock);
}

function isPlain(v: unknown): v is Row {
  return !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof Uint8Array) && !Buffer.isBuffer(v);
}

/** Decimals become numbers and Prisma's null markers become null; everything is copied. */
function store(v: unknown): unknown {
  if (v === Prisma.JsonNull || v === Prisma.DbNull || v === Prisma.AnyNull) return null;
  if (v instanceof Prisma.Decimal) return Number(v.toString());
  if (v instanceof Date) return new Date(v.getTime());
  if (Buffer.isBuffer(v)) return Buffer.from(v);
  if (v instanceof Uint8Array) return new Uint8Array(v);
  if (Array.isArray(v)) return v.map(store);
  if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, store(x)]));
  return v;
}

const copy = (v: unknown) => store(v);

function jsonPath(value: unknown, path: string[]): unknown {
  return path.reduce<unknown>((v, k) => (isPlain(v) || Array.isArray(v) ? (v as Row)[k] : undefined), value);
}

function equal(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (b instanceof Prisma.Decimal) return Number(a) === Number(b.toString());
  if (isPlain(a) || Array.isArray(a)) return JSON.stringify(a) === JSON.stringify(b);
  return (a ?? null) === (b ?? null);
}

function compare(a: unknown, b: unknown): number {
  const x = a instanceof Date ? a.getTime() : (a as number);
  const y = b instanceof Date ? b.getTime() : (b as number);
  return x < y ? -1 : x > y ? 1 : 0;
}

function fieldMatches(value: unknown, cond: unknown): boolean {
  if (!isPlain(cond) || cond instanceof Prisma.Decimal) return equal(value, cond);
  return Object.entries(cond).every(([op, arg]) => {
    switch (op) {
      case 'equals':
        return 'path' in cond ? true : equal(value, arg);
      case 'path':
        return equal(jsonPath(value, arg as string[]), (cond as Row).equals);
      case 'in':
        return (arg as unknown[]).some((x) => equal(value, x));
      case 'notIn':
        return !(arg as unknown[]).some((x) => equal(value, x));
      case 'not':
        return isPlain(arg) ? !fieldMatches(value, arg) : !equal(value, arg);
      case 'gt':
        return value != null && compare(value, arg) > 0;
      case 'gte':
        return value != null && compare(value, arg) >= 0;
      case 'lt':
        return value != null && compare(value, arg) < 0;
      case 'lte':
        return value != null && compare(value, arg) <= 0;
      case 'startsWith':
        return typeof value === 'string' && value.startsWith(arg as string);
      case 'contains':
        return typeof value === 'string' && value.includes(arg as string);
      case 'mode':
        return true;
      default:
        throw new Error(`fake-database: unsupported filter ${op}`);
    }
  });
}

function compoundFields(model: string, key: string): string[] | null {
  return UNIQUE[model]?.find((fields) => fields.length > 1 && fields.join('_') === key) ?? null;
}

function matches(model: string, row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond === undefined) return true;
    if (key === 'AND') return (Array.isArray(cond) ? cond : [cond]).every((w) => matches(model, row, w));
    if (key === 'OR') return (cond as Where[]).some((w) => matches(model, row, w));
    if (key === 'NOT') return !(Array.isArray(cond) ? cond : [cond]).some((w) => matches(model, row, w));
    const compound = compoundFields(model, key);
    if (compound) return compound.every((f) => equal(row[f], cond[f]));
    const rel = RELATIONS[model]?.[key];
    if (rel) {
      const related = relatedRows(model, row, key);
      if (!rel.many) return cond === null ? related.length === 0 : related.some((r) => matches(rel.model, r, (cond as Row).is ?? cond));
      if ('some' in cond) return related.some((r) => matches(rel.model, r, cond.some));
      if ('every' in cond) return related.every((r) => matches(rel.model, r, cond.every));
      if ('none' in cond) return !related.some((r) => matches(rel.model, r, cond.none));
      throw new Error(`fake-database: unsupported relation filter on ${model}.${key}`);
    }
    return fieldMatches(row[key], cond);
  });
}

function relatedRows(model: string, row: Row, key: string): Row[] {
  const rel = RELATIONS[model]?.[key];
  if (!rel) throw new Error(`fake-database: ${model}.${key} is not a known relation`);
  if (row[rel.local] == null) return [];
  return [...table(rel.model).values()].filter((r) => equal(r[rel.foreign], row[rel.local]));
}

function sortRows(rows: Row[], orderBy: unknown): Row[] {
  const orders = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Row[];
  if (!orders.length) return rows;
  return [...rows].sort((a, b) => {
    for (const o of orders) {
      const [field, dir] = Object.entries(o)[0];
      const c = compare(a[field] ?? -Infinity, b[field] ?? -Infinity);
      if (c) return dir === 'desc' ? -c : c;
    }
    return 0;
  });
}

interface Shape {
  select?: Row;
  include?: Row;
}

function shape(model: string, row: Row, args: Shape): Row {
  if (args.select) {
    const out: Row = {};
    for (const [key, spec] of Object.entries(args.select)) {
      if (!spec) continue;
      if (key === '_count') throw new Error('fake-database: _count in select is not modelled');
      if (RELATIONS[model]?.[key]) out[key] = relation(model, row, key, spec);
      else out[key] = copy(row[key]) ?? null;
    }
    return out;
  }
  const out = copy(row) as Row;
  for (const [key, spec] of Object.entries(args.include ?? {})) if (spec) out[key] = relation(model, row, key, spec);
  return out;
}

function relation(model: string, row: Row, key: string, spec: unknown): Row | Row[] | null {
  const rel = RELATIONS[model][key];
  const args = (isPlain(spec) ? spec : {}) as Shape & { where?: Where; orderBy?: unknown; take?: number };
  let rows = relatedRows(model, row, key).filter((r) => matches(rel.model, r, args.where));
  rows = sortRows(rows, args.orderBy);
  if (args.take !== undefined) rows = rows.slice(0, args.take);
  const shaped = rows.map((r) => shape(rel.model, r, args));
  return rel.many ? shaped : (shaped[0] ?? null);
}

function uniqueError(model: string, fields: string[]): Error {
  return new Prisma.PrismaClientKnownRequestError(`Unique constraint failed on the fields: (${fields.join(', ')}) of ${model}`, {
    code: 'P2002',
    clientVersion: 'fake',
    meta: { target: fields },
  });
}

function checkUnique(model: string, row: Row) {
  for (const fields of UNIQUE[model] ?? []) {
    if (fields.some((f) => row[f] == null)) continue;
    for (const other of table(model).values()) {
      if (other.id !== row.id && fields.every((f) => equal(other[f], row[f]))) throw uniqueError(model, fields);
    }
  }
}

function applyData(row: Row, data: Row): Row {
  const next = { ...row };
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (isPlain(v) && ('increment' in v || 'decrement' in v)) next[k] = Number(row[k] ?? 0) + Number(v.increment ?? 0) - Number(v.decrement ?? 0);
    else if (isPlain(v) && 'set' in v) next[k] = store(v.set);
    else if (isPlain(v) && ('create' in v || 'connect' in v || 'update' in v)) throw new Error(`fake-database: nested write on ${k} is not modelled`);
    else next[k] = store(v);
  }
  return next;
}

function insert(model: string, data: Row): Row {
  const now = tick();
  const row = applyData({ id: `${model}_${++seq}`, ...DEFAULTS[model], createdAt: now, updatedAt: now }, data);
  checkUnique(model, row);
  table(model).set(row.id, row);
  return row;
}

function findOne(model: string, where: Where): Row | undefined {
  return [...table(model).values()].find((r) => matches(model, r, where));
}

function replace(model: string, row: Row, data: Row): Row {
  const next = applyData(row, { ...data, updatedAt: data.updatedAt ?? tick() });
  checkUnique(model, next);
  table(model).set(next.id, next);
  return next;
}

function notFound(model: string): Error {
  return new Prisma.PrismaClientKnownRequestError(`No ${model} found`, { code: 'P2025', clientVersion: 'fake' });
}

function delegate(model: string) {
  const all = () => [...table(model).values()];
  const many = (args: Row = {}) => {
    let rows = sortRows(all().filter((r) => matches(model, r, args.where)), args.orderBy);
    if (args.skip) rows = rows.slice(args.skip);
    if (args.take !== undefined) rows = rows.slice(0, args.take);
    return rows;
  };
  return {
    findUnique: async (args: Row) => {
      const r = findOne(model, args.where);
      return r ? shape(model, r, args) : null;
    },
    findUniqueOrThrow: async (args: Row) => {
      const r = findOne(model, args.where);
      if (!r) throw notFound(model);
      return shape(model, r, args);
    },
    findFirst: async (args: Row = {}) => {
      const r = many({ ...args, take: 1 })[0];
      return r ? shape(model, r, args) : null;
    },
    findFirstOrThrow: async (args: Row = {}) => {
      const r = many({ ...args, take: 1 })[0];
      if (!r) throw notFound(model);
      return shape(model, r, args);
    },
    findMany: async (args: Row = {}) => many(args).map((r) => shape(model, r, args)),
    count: async (args: Row = {}) => many(args).length,
    aggregate: async (args: Row = {}) => {
      const rows = many(args);
      const out: Row = {};
      if (args._sum) {
        out._sum = Object.fromEntries(
          Object.keys(args._sum).map((f) => {
            const vals = rows.map((r) => r[f]).filter((v) => v != null);
            return [f, vals.length ? new Prisma.Decimal(vals.reduce((s, v) => s + Number(v), 0)) : null];
          }),
        );
      }
      if (args._count) out._count = rows.length;
      return out;
    },
    create: async (args: Row) => shape(model, insert(model, args.data), args),
    createMany: async (args: Row) => {
      for (const d of args.data) insert(model, d);
      return { count: args.data.length };
    },
    update: async (args: Row) => {
      const r = findOne(model, args.where);
      if (!r) throw notFound(model);
      return shape(model, replace(model, r, args.data), args);
    },
    updateMany: async (args: Row) => {
      const hits = all().filter((r) => matches(model, r, args.where));
      for (const r of hits) replace(model, r, args.data);
      return { count: hits.length };
    },
    upsert: async (args: Row) => {
      const r = findOne(model, args.where);
      return shape(model, r ? replace(model, r, args.update) : insert(model, args.create), args);
    },
    delete: async (args: Row) => {
      const r = findOne(model, args.where);
      if (!r) throw notFound(model);
      table(model).delete(r.id);
      return shape(model, r, args);
    },
    deleteMany: async (args: Row = {}) => {
      const hits = all().filter((r) => matches(model, r, args.where));
      for (const r of hits) table(model).delete(r.id);
      return { count: hits.length };
    },
  };
}

/** The one raw statement the pipeline runs: ai-pipeline's gateway adding a call's cost to its stage row. */
async function executeRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<number> {
  const sql = strings.join('?');
  if (/^UPDATE build_jobs SET "costUsd" = COALESCE\("costUsd", 0\) \+ \? WHERE id = \?$/.test(sql.trim())) {
    const [amount, id] = values;
    const row = table('buildJob').get(id as string);
    if (!row) return 0;
    row.costUsd = Number(row.costUsd ?? 0) + Number(String(amount));
    return 1;
  }
  throw new Error(`fake-database: raw SQL is not modelled: ${sql}`);
}

const delegates = new Map<string, ReturnType<typeof delegate>>();

export const prisma: any = new Proxy(
  {},
  {
    get(_t, key: string | symbol) {
      if (typeof key === 'symbol' || key === 'then') return undefined;
      if (key === '$transaction') {
        return async (arg: unknown) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg as Promise<unknown>[]));
      }
      if (key === '$executeRaw') return executeRaw;
      if (key === '$queryRaw' || key === '$executeRawUnsafe' || key === '$queryRawUnsafe') {
        return () => {
          throw new Error(`fake-database: ${key} is not modelled`);
        };
      }
      if (key === '$connect' || key === '$disconnect') return async () => undefined;
      if (key.startsWith('$')) throw new Error(`fake-database: ${key} is not modelled`);
      let d = delegates.get(key);
      if (!d) delegates.set(key, (d = delegate(key)));
      return d;
    },
  },
);

export class PrismaClient {
  constructor() {
    return prisma;
  }
}

/** Test helpers: the rows of a table (live objects; read only), seeding and a clean slate. */
export const fakeDb = {
  rows(model: string): Row[] {
    return [...table(model).values()];
  },
  get(model: string, id: string): Row | undefined {
    return table(model).get(id);
  },
  seed(model: string, data: Row): Row {
    return insert(model, data);
  },
  reset() {
    tables.clear();
    seq = 0;
    clock = Date.parse('2026-12-05T12:00:00Z');
  },
};
