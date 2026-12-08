import type { LogLevel, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';

/**
 * Read-only queries behind /admin/portal/logs: the admin audit trail
 * (SystemAdminAuditLog, written by logSystemAdminAction) and the server log
 * (ServerLog, written by lib/logger). Both are paginated, newest first.
 */

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
const MAX_QUERY = 200;
const LEVELS: LogLevel[] = ['INFO', 'WARN', 'ERROR'];

export interface Paging {
  page: number;
  pageSize: number;
}

export function readPaging(params: URLSearchParams): Paging {
  const page = Number.parseInt(params.get('page') ?? '', 10);
  const pageSize = Number.parseInt(params.get('pageSize') ?? '', 10);
  return {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize: Number.isFinite(pageSize) && pageSize > 0 ? Math.min(pageSize, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
  };
}

function text(params: URLSearchParams, key: string): string | undefined {
  const value = params.get(key)?.trim();
  return value ? value.slice(0, MAX_QUERY) : undefined;
}

/** `from` and `to` are dates (YYYY-MM-DD, UTC); `to` includes the whole day. */
export function readDateRange(params: URLSearchParams): { gte?: Date; lt?: Date } | undefined {
  const parse = (v: string | undefined) => {
    if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
    const d = new Date(`${v}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  const from = parse(text(params, 'from'));
  const to = parse(text(params, 'to'));
  if (!from && !to) return undefined;
  return {
    ...(from && { gte: from }),
    ...(to && { lt: new Date(to.getTime() + 24 * 60 * 60 * 1000) }),
  };
}

export interface PageOf<T> {
  data: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

function pageOf<T>(data: T[], total: number, paging: Paging): PageOf<T> {
  return {
    data,
    pagination: { ...paging, total, totalPages: Math.max(1, Math.ceil(total / paging.pageSize)) },
  };
}

/** Actions that only record that someone looked (VIEW_HEALTH_STATUS…): most of the trail, and rarely what is sought. */
export const VIEW_ACTION_PREFIX = 'VIEW_';

/**
 * The audit filters as a where clause. `kind` is changes (anything but a
 * view), views, or everything (absent). `omit` leaves filters out, for facet
 * counts that must not be narrowed by their own choice.
 */
export function auditWhere(
  params: URLSearchParams,
  omit: Array<'action' | 'resourceType' | 'performedBy' | 'kind'> = [],
): Prisma.SystemAdminAuditLogWhereInput {
  const q = text(params, 'q');
  const status = text(params, 'status');
  const kind = omit.includes('kind') ? undefined : text(params, 'kind');
  const range = readDateRange(params);
  const keep = (key: 'action' | 'resourceType' | 'performedBy') => (omit.includes(key) ? undefined : text(params, key));
  return {
    AND: [
      ...(kind === 'changes' ? [{ NOT: { action: { startsWith: VIEW_ACTION_PREFIX } } }] : []),
      ...(kind === 'views' ? [{ action: { startsWith: VIEW_ACTION_PREFIX } }] : []),
    ],
    ...(keep('action') && { action: keep('action') }),
    ...(keep('resourceType') && { resourceType: keep('resourceType') }),
    ...(keep('performedBy') && { performedBy: keep('performedBy') }),
    ...(text(params, 'resourceId') && { resourceId: text(params, 'resourceId') }),
    ...(status === 'success' || status === 'failure' ? { status } : {}),
    ...(range && { performedAt: range }),
    ...(q && {
      OR: [
        { action: { contains: q, mode: 'insensitive' } },
        { resourceName: { contains: q, mode: 'insensitive' } },
        { resourceId: { contains: q } },
        { justification: { contains: q, mode: 'insensitive' } },
        { errorMessage: { contains: q, mode: 'insensitive' } },
      ],
    }),
  };
}

/** Who each user id was, for showing performers. */
export async function performersById(ids: string[]) {
  const unique = [...new Set(ids)];
  const users = unique.length
    ? await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, email: true, name: true } })
    : [];
  return new Map(users.map((u) => [u.id, u]));
}

export async function listAuditLogs(params: URLSearchParams) {
  const paging = readPaging(params);
  const where = auditWhere(params);

  const [rows, total] = await Promise.all([
    prisma.systemAdminAuditLog.findMany({
      where,
      orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
      skip: (paging.page - 1) * paging.pageSize,
      take: paging.pageSize,
    }),
    prisma.systemAdminAuditLog.count({ where }),
  ]);

  // performedBy is a user id; show who that was.
  const byId = await performersById(rows.map((r) => r.performedBy));

  return pageOf(
    rows.map((r) => ({
      id: r.id,
      performedAt: r.performedAt,
      action: r.action,
      resourceType: r.resourceType,
      resourceId: r.resourceId,
      resourceName: r.resourceName,
      changes: r.changes,
      justification: r.justification,
      status: r.status,
      errorMessage: r.errorMessage,
      performedBy: r.performedBy,
      performer: byId.get(r.performedBy) ?? null,
    })),
    total,
    paging,
  );
}

export async function listServerLogs(params: URLSearchParams) {
  const paging = readPaging(params);
  const q = text(params, 'q');
  const level = text(params, 'level')?.toUpperCase() as LogLevel | undefined;
  const range = readDateRange(params);
  const where: Prisma.ServerLogWhereInput = {
    ...(level && LEVELS.includes(level) && { level }),
    ...(text(params, 'source') && { source: { startsWith: text(params, 'source') } }),
    ...(range && { createdAt: range }),
    ...(q && { message: { contains: q, mode: 'insensitive' } }),
  };

  const [rows, total] = await Promise.all([
    prisma.serverLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (paging.page - 1) * paging.pageSize,
      take: paging.pageSize,
    }),
    prisma.serverLog.count({ where }),
  ]);

  return pageOf(rows, total, paging);
}
