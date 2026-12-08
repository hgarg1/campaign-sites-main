/**
 * The admin portal's user list, read straight from the database: real paging,
 * a real total, and every filter the Users page offers applied in the query.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';

export type AdminUserStatus = 'active' | 'suspended' | 'deleted';

export type AdminUserRow = {
  id: string;
  email: string;
  name: string | null;
  role: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
  status: AdminUserStatus;
  organizationCount: number;
  websiteCount: number;
  createdAt: string;
  /** Last successful sign-in; null when the user has never signed in (or not since this was recorded). */
  lastLogin: string | null;
};

export type UserListFilters = {
  role?: string | null;
  status?: string | null;
  search?: string | null;
  /** 'active_week' | 'active_month' | 'dormant' (no sign-in in 90 days, or never). */
  activity?: string | null;
  createdFrom?: string | null;
  createdTo?: string | null;
  lastLoginFrom?: string | null;
  lastLoginTo?: string | null;
};

const DAY = 24 * 60 * 60 * 1000;
const ROLES = ['USER', 'ADMIN', 'GLOBAL_ADMIN'] as const;

export function userStatus(u: { deletedAt: Date | null; suspendedAt: Date | null }): AdminUserStatus {
  if (u.deletedAt) return 'deleted';
  if (u.suspendedAt) return 'suspended';
  return 'active';
}

/** A YYYY-MM-DD (or ISO) date; `endOfDay` moves a bare date to its last millisecond. */
function parseDate(value: string | null | undefined, endOfDay = false): Date | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(d.getTime() + DAY - 1);
  return d;
}

export class UserFilterError extends Error {}

/** The Prisma `where` for a set of list filters. Throws UserFilterError on a bad value. */
export function buildUserWhere(filters: UserListFilters, now: Date = new Date()): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];

  if (filters.role) {
    if (!(ROLES as readonly string[]).includes(filters.role)) throw new UserFilterError(`Unknown role: ${filters.role}`);
    and.push({ role: filters.role as (typeof ROLES)[number] });
  }

  // Deleted accounts are hidden unless asked for: that is what "deleted" means here.
  switch (filters.status || '') {
    case '':
      and.push({ deletedAt: null });
      break;
    case 'active':
      and.push({ deletedAt: null, suspendedAt: null });
      break;
    case 'suspended':
      and.push({ deletedAt: null, suspendedAt: { not: null } });
      break;
    case 'deleted':
      and.push({ deletedAt: { not: null } });
      break;
    default:
      throw new UserFilterError(`Unknown status: ${filters.status}`);
  }

  const search = filters.search?.trim();
  if (search) {
    and.push({
      OR: [
        { email: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
      ],
    });
  }

  const createdFrom = parseDate(filters.createdFrom);
  const createdTo = parseDate(filters.createdTo, true);
  if (createdFrom || createdTo) {
    and.push({ createdAt: { ...(createdFrom && { gte: createdFrom }), ...(createdTo && { lte: createdTo }) } });
  }

  const loginFrom = parseDate(filters.lastLoginFrom);
  const loginTo = parseDate(filters.lastLoginTo, true);
  if (loginFrom || loginTo) {
    and.push({ lastLoginAt: { ...(loginFrom && { gte: loginFrom }), ...(loginTo && { lte: loginTo }) } });
  }

  switch (filters.activity || '') {
    case '':
      break;
    case 'active_week':
      and.push({ lastLoginAt: { gte: new Date(now.getTime() - 7 * DAY) } });
      break;
    case 'active_month':
      and.push({ lastLoginAt: { gte: new Date(now.getTime() - 30 * DAY) } });
      break;
    case 'dormant':
      and.push({ OR: [{ lastLoginAt: null }, { lastLoginAt: { lt: new Date(now.getTime() - 90 * DAY) } }] });
      break;
    default:
      throw new UserFilterError(`Unknown activity: ${filters.activity}`);
  }

  return { AND: and };
}

export async function listAdminUsers(
  filters: UserListFilters,
  page: number,
  pageSize: number,
  now: Date = new Date()
): Promise<{ data: AdminUserRow[]; pagination: { page: number; pageSize: number; total: number } }> {
  const where = buildUserWhere(filters, now);
  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        lastLoginAt: true,
        deletedAt: true,
        suspendedAt: true,
        _count: { select: { organizations: true, websites: true } },
      },
    }),
  ]);

  return {
    data: rows.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      status: userStatus(u),
      organizationCount: u._count.organizations,
      websiteCount: u._count.websites,
      createdAt: u.createdAt.toISOString(),
      lastLogin: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    })),
    pagination: { page, pageSize, total },
  };
}
