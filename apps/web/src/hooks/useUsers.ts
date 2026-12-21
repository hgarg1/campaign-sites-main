'use client';

import { useCallback, useEffect, useState } from 'react';
import { announceChange } from '@/lib/live';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { topics } from '@/lib/live-topics';

export interface User {
  id: string;
  email: string;
  name: string | null;
  role: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
  status: 'active' | 'suspended' | 'deleted';
  organizationCount: number;
  websiteCount: number;
  createdAt: string;
  /** Last successful sign-in; null when the user has never signed in. */
  lastLogin: string | null;
}

export type UserActivityItem = {
  id: string;
  type:
    | 'account_created'
    | 'login'
    | 'password_changed'
    | 'website_created'
    | 'website_published'
    | 'invite_sent'
    | 'invite_accepted'
    | 'admin_action';
  title: string;
  description?: string;
  timestamp: string;
};

/** What GET /api/admin/users/[id] returns. */
export interface UserDetail extends User {
  passwordChangedAt: string | null;
  suspendedAt: string | null;
  suspendedBy: { id: string; name: string | null; email: string } | null;
  deletedAt: string | null;
  passkeyCount: number;
  organizations: Array<{ id: string; name: string; memberRole: 'OWNER' | 'ADMIN' | 'MEMBER' }>;
  systemAdmin: { id: string; isActive: boolean; roles: Array<{ id: string; name: string }> } | null;
  activity: UserActivityItem[];
}

interface UsersResponse {
  data: User[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
  };
}

/** Every filter GET /api/admin/users understands. Empty values are not sent. */
export interface UserListFilters {
  role?: string;
  status?: string;
  search?: string;
  activity?: string;
  createdFrom?: string;
  createdTo?: string;
  lastLoginFrom?: string;
  lastLoginTo?: string;
}

interface UseUsersOptions extends UserListFilters {
  pageSize?: number;
}

/** Throw the server's own error message, not just a status code. */
async function ensureOk(response: Response): Promise<any> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error((body as { error?: string } | null)?.error ?? `HTTP ${response.status}`);
  }
  return body;
}

export function useUsers(options: UseUsersOptions = {}, live: ResourceLive = {}) {
  const { pageSize = 20, ...filters } = options;
  const filterKey = JSON.stringify(
    Object.fromEntries(Object.entries(filters).filter(([, v]) => typeof v === 'string' && v !== ''))
  );
  const [page, setPage] = useState(1);

  // A new filter set starts again from the first page.
  useEffect(() => {
    setPage(1);
  }, [filterKey]);

  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    ...(JSON.parse(filterKey) as Record<string, string>),
  });
  // LIVE-11: sign-ups, suspensions and deletions made elsewhere show here.
  const r = useLiveResource<UsersResponse | null>(`/api/admin/users?${params}`, null, undefined, { topics: [topics.admin.users], ...live });

  return {
    data: r.data?.data ?? [],
    loading: r.loading,
    error: r.error,
    pagination: r.data?.pagination ?? { page, pageSize, total: 0 },
    refetch: r.refetch,
    setPage,
  };
}

/**
 * One user's details, and the actions on them. Actions throw the server's
 * message on failure and leave the loaded user alone: call `refetch` after a
 * success to show the new state.
 */
export function useUser(userId: string, live: ResourceLive = {}) {
  const r = useLiveResource<UserDetail | null>(userId ? `/api/admin/users/${userId}` : null, null, (j) => (j as { data: UserDetail }).data, {
    topics: [topics.admin.user(userId), topics.admin.users],
    ...live,
  });
  const fetchUser = r.refetch;
  const data = r.data;
  const loading = r.loading;
  const error = r.error;

  const post = useCallback(
    async (path: string, body: unknown, method = 'POST') => {
      const result = await ensureOk(
        await globalThis.fetch(`/api/admin/users/${userId}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      );
      announceChange(topics.admin.user(userId), topics.admin.users);
      return result;
    },
    [userId]
  );

  const suspendUser = useCallback((justification: string) => post('/suspend', { justification }), [post]);
  const unsuspendUser = useCallback((justification: string) => post('/unsuspend', { justification }), [post]);
  const resetPassword = useCallback(() => post('/reset-password', {}), [post]);
  const deleteUser = useCallback((justification?: string) => post('', { justification }, 'DELETE'), [post]);

  return {
    data,
    loading,
    error,
    refetch: fetchUser,
    suspendUser,
    unsuspendUser,
    resetPassword,
    deleteUser,
  };
}
