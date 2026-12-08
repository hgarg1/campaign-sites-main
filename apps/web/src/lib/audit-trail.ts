/**
 * The admin audit trail page's overview, detail and export, over the same
 * filters as its list (lib/admin-logs `auditWhere`): counts and activity over
 * time, the actions, resource types and people to filter by, one entry with
 * what happened around it, and a CSV of what is filtered.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { auditWhere, performersById, readDateRange, VIEW_ACTION_PREFIX } from '@/lib/admin-logs';

const DAY_MS = 86_400_000;
/** With no dates chosen, the chart shows this many days up to today. */
export const DEFAULT_CHART_DAYS = 30;
/** Longer spans are drawn by week. */
const WEEKLY_AFTER_DAYS = 120;
/** At most this many entries are bucketed for the chart. */
const CHART_ROW_CAP = 50_000;
const FACET_SIZE = 12;
export const EXPORT_ROW_CAP = 5_000;

const isView = (action: string) => action.startsWith(VIEW_ACTION_PREFIX);
const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
/** Monday of the UTC week. */
const weekOf = (d: Date) => {
  const day = dayOf(d);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS);
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

export interface ActivityBucket {
  /** First day of the bucket, YYYY-MM-DD (UTC). */
  start: string;
  changes: number;
  views: number;
  failures: number;
}

/** The range the chart covers: the chosen dates, or the last DEFAULT_CHART_DAYS days. */
function chartRange(params: URLSearchParams, now: Date) {
  const chosen = readDateRange(params);
  const end = chosen?.lt ?? new Date(dayOf(now).getTime() + DAY_MS);
  const start = chosen?.gte ?? new Date(end.getTime() - DEFAULT_CHART_DAYS * DAY_MS);
  return { start, end };
}

export function bucketActivity(
  rows: Array<{ performedAt: Date; action: string; status: string }>,
  start: Date,
  end: Date,
): { bucket: 'day' | 'week'; buckets: ActivityBucket[] } {
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS));
  const bucket = days > WEEKLY_AFTER_DAYS ? 'week' : 'day';
  const floor = bucket === 'week' ? weekOf : dayOf;
  const step = bucket === 'week' ? 7 * DAY_MS : DAY_MS;
  const buckets = new Map<string, ActivityBucket>();
  for (let t = floor(start).getTime(); t < end.getTime(); t += step) {
    const key = iso(new Date(t));
    buckets.set(key, { start: key, changes: 0, views: 0, failures: 0 });
  }
  for (const row of rows) {
    const b = buckets.get(iso(floor(row.performedAt)));
    if (!b) continue;
    if (isView(row.action)) b.views += 1;
    else b.changes += 1;
    if (row.status === 'failure') b.failures += 1;
  }
  return { bucket, buckets: [...buckets.values()] };
}

async function facet(field: 'action' | 'resourceType' | 'performedBy', where: Prisma.SystemAdminAuditLogWhereInput) {
  const groups = await prisma.systemAdminAuditLog.groupBy({
    by: [field],
    where,
    _count: { _all: true },
    orderBy: { _count: { [field]: 'desc' } },
    take: FACET_SIZE,
  });
  return groups.map((g) => ({ value: g[field] as string, count: g._count._all }));
}

/** GET /api/admin/logs/audit/summary: totals, activity over time and the filter choices, for the filters given. */
export async function auditSummary(params: URLSearchParams, now = new Date()) {
  const where = auditWhere(params);
  const anyKind = auditWhere(params, ['kind']);
  const { start, end } = chartRange(params, now);
  const chartWhere: Prisma.SystemAdminAuditLogWhereInput = { AND: [where, { performedAt: { gte: start, lt: end } }] };

  const [total, failures, changes, views, people, chartRows, actions, resourceTypes, performers] = await Promise.all([
    prisma.systemAdminAuditLog.count({ where }),
    prisma.systemAdminAuditLog.count({ where: { AND: [where, { status: 'failure' }] } }),
    prisma.systemAdminAuditLog.count({ where: { AND: [anyKind, { NOT: { action: { startsWith: VIEW_ACTION_PREFIX } } }] } }),
    prisma.systemAdminAuditLog.count({ where: { AND: [anyKind, { action: { startsWith: VIEW_ACTION_PREFIX } }] } }),
    prisma.systemAdminAuditLog.groupBy({ by: ['performedBy'], where, _count: { _all: true } }),
    prisma.systemAdminAuditLog.findMany({
      where: chartWhere,
      select: { performedAt: true, action: true, status: true },
      orderBy: { performedAt: 'desc' },
      take: CHART_ROW_CAP,
    }),
    facet('action', auditWhere(params, ['action'])),
    facet('resourceType', auditWhere(params, ['resourceType'])),
    facet('performedBy', auditWhere(params, ['performedBy'])),
  ]);

  const who = await performersById(performers.map((p) => p.value));
  const latest = await prisma.systemAdminAuditLog.findFirst({ where, orderBy: { performedAt: 'desc' }, select: { performedAt: true } });

  return {
    totals: { total, failures, changes, views, people: people.length },
    latestAt: latest?.performedAt ?? null,
    activity: { from: iso(start), to: iso(new Date(end.getTime() - DAY_MS)), truncated: chartRows.length >= CHART_ROW_CAP, ...bucketActivity(chartRows, start, end) },
    facets: {
      actions,
      resourceTypes,
      performers: performers.map((p) => ({ ...p, user: who.get(p.value) ?? null })),
    },
  };
}

function serialize<T extends { performedBy: string }>(row: T, who: Map<string, { id: string; email: string; name: string | null }>) {
  return { ...row, performer: who.get(row.performedBy) ?? null };
}

const RELATED = 8;
const AROUND_MS = 2 * 60 * 60 * 1000;

/** GET /api/admin/logs/audit/[id]: one entry, and what happened around it. */
export async function auditEntry(id: string) {
  const entry = await prisma.systemAdminAuditLog.findUnique({ where: { id } });
  if (!entry) return null;
  const at = entry.performedAt.getTime();
  const [sameResource, samePerson, resourceCount] = await Promise.all([
    prisma.systemAdminAuditLog.findMany({
      where: { resourceType: entry.resourceType, resourceId: entry.resourceId, NOT: { id } },
      orderBy: { performedAt: 'desc' },
      take: RELATED,
    }),
    prisma.systemAdminAuditLog.findMany({
      where: {
        performedBy: entry.performedBy,
        NOT: { id },
        performedAt: { gte: new Date(at - AROUND_MS), lte: new Date(at + AROUND_MS) },
      },
      orderBy: { performedAt: 'desc' },
      take: RELATED,
    }),
    prisma.systemAdminAuditLog.count({ where: { resourceType: entry.resourceType, resourceId: entry.resourceId } }),
  ]);
  const who = await performersById([entry.performedBy, ...sameResource.map((r) => r.performedBy), ...samePerson.map((r) => r.performedBy)]);
  return {
    entry: serialize(entry, who),
    related: {
      sameResource: sameResource.map((r) => serialize(r, who)),
      samePerson: samePerson.map((r) => serialize(r, who)),
      resourceCount,
      aroundMinutes: AROUND_MS / 60_000,
    },
  };
}

/** A CSV cell: quoted, and never read as a formula by a spreadsheet. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const CSV_COLUMNS = ['performedAt', 'action', 'status', 'resourceType', 'resourceId', 'resourceName', 'performerEmail', 'performerName', 'performedBy', 'justification', 'errorMessage', 'changes'] as const;

/** GET /api/admin/logs/audit/export: the filtered entries as CSV, newest first, at most EXPORT_ROW_CAP. */
export async function auditCsv(params: URLSearchParams) {
  const rows = await prisma.systemAdminAuditLog.findMany({
    where: auditWhere(params),
    orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
    take: EXPORT_ROW_CAP,
  });
  const who = await performersById(rows.map((r) => r.performedBy));
  const lines = [CSV_COLUMNS.join(',')];
  for (const r of rows) {
    const p = who.get(r.performedBy);
    const record: Record<(typeof CSV_COLUMNS)[number], unknown> = {
      performedAt: r.performedAt,
      action: r.action,
      status: r.status,
      resourceType: r.resourceType,
      resourceId: r.resourceId,
      resourceName: r.resourceName,
      performerEmail: p?.email,
      performerName: p?.name,
      performedBy: r.performedBy,
      justification: r.justification,
      errorMessage: r.errorMessage,
      changes: r.changes,
    };
    lines.push(CSV_COLUMNS.map((c) => csvCell(record[c])).join(','));
  }
  return { csv: `${lines.join('\r\n')}\r\n`, rows: rows.length, capped: rows.length >= EXPORT_ROW_CAP };
}
