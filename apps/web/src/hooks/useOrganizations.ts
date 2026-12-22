'use client';

import { useCallback, useState } from 'react';
import { announceChange } from '@/lib/live';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  whiteLabel: boolean;
  customDomain: string | null;
  memberCount: number;
  websiteCount: number;
  /** The org's own status (Organization.ownStatus); an ancestor's suspension is not folded in. */
  status: 'active' | 'suspended' | 'deactivated';
  createdAt: string;
  owner?: {
    id: string;
    name: string | null;
    email: string;
  };
}

/** A row of OrganizationMember, with its user and custom role (GET /api/admin/organizations/:id/members). */
export interface OrganizationMember {
  id: string;
  userId: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  customRole: { id: string; name: string } | null;
  user: {
    id: string;
    name: string | null;
    email: string;
    lastLoginAt: string | null;
    suspendedAt: string | null;
  };
}

/** The route's error message, or the status when it gave none. */
async function failure(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return new Error(body?.error ?? `HTTP ${response.status}`);
}

export interface OrganizationWebsite {
  id: string;
  name: string;
  slug: string;
  status: 'DRAFT' | 'BUILDING' | 'AUDITING' | 'DEPLOYING' | 'PUBLISHED' | 'FAILED';
  publishedAt: string | null;
  createdAt: string;
}

/** PW-408: the org's usage report, as the org sees it (lib/usage). */
import type { TenantUsage } from './useTenant';
import { topics, wholeOrg } from '@/lib/live-topics';
export type OrganizationUsage = TenantUsage;

interface OrganizationsResponse {
  data: Organization[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
  };
}

interface UseOrganizationsOptions {
  page?: number;
  pageSize?: number;
  whiteLabel?: boolean;
  status?: string;
  search?: string;
}

/** LIVE-11: every admin organization hook follows changes made elsewhere (a tenant, another admin, another tab). */
const listOf = <T,>(json: unknown): T[] => {
  const j = json as { data?: T[] } | T[];
  return (Array.isArray(j) ? j : j?.data ?? []) as T[];
};

// The lists and details read the admin snapshot (8 queries a build), so they refresh on the slow
// cadence; an announced change still refreshes them at once.
export function useOrganizations(options: UseOrganizationsOptions = {}, live: ResourceLive = {}) {
  const { page: initialPage, pageSize: initialPageSize, whiteLabel, status, search } = options;
  const [page, setPage] = useState(initialPage ?? 1);
  const pageSize = initialPageSize ?? 20;
  const params = new URLSearchParams({
    page: String(initialPage ?? page),
    pageSize: String(pageSize),
    ...(whiteLabel !== undefined && { whiteLabel: String(whiteLabel) }),
    ...(status && { status }),
    ...(search && { search }),
  });
  const r = useLiveResource<OrganizationsResponse | null>(`/api/admin/organizations?${params}`, null, undefined, { cadence: 'slow', topics: [topics.admin.organizations], ...live });
  return {
    data: r.data?.data ?? [],
    loading: r.loading,
    error: r.error,
    pagination: r.data?.pagination ?? { page, pageSize, total: 0 },
    refetch: r.refetch,
    setPage,
  };
}

export function useOrganization(organizationId: string, live: ResourceLive = {}) {
  const r = useLiveResource<Organization | null>(`/api/admin/organizations/${organizationId}`, null, undefined, { cadence: 'slow', topics: [...wholeOrg(organizationId), topics.admin.organizations], ...live });
  const { refetch } = r;

  /** White label only: status changes go through the suspend and reactivate routes (lib/org-status-action). */
  const updateOrganization = useCallback(async (updates: { whiteLabel: boolean }, justification: string) => {
    const response = await globalThis.fetch(`/api/admin/organizations/${organizationId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...updates, justification }),
    });
    if (!response.ok) throw await failure(response);
    announceChange(topics.org(organizationId).all, topics.admin.organizations);
    await refetch();
  }, [organizationId, refetch]);

  return { data: r.data, loading: r.loading, error: r.error, refetch, updateOrganization };
}

export function useOrganizationMembers(organizationId: string, live: ResourceLive = {}) {
  const r = useLiveResource<OrganizationMember[]>(`/api/admin/organizations/${organizationId}/members`, [], listOf, { topics: [topics.org(organizationId).team], ...live });
  const { refetch } = r;

  // Both require a justification (it goes in the audit log) and surface the route's refusal,
  // such as removing or demoting the last owner.
  const updateMemberRole = useCallback(async (memberId: string, role: 'OWNER' | 'ADMIN' | 'MEMBER', justification: string) => {
    const response = await globalThis.fetch(`/api/admin/organizations/${organizationId}/members/${memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, justification }),
    });
    if (!response.ok) throw await failure(response);
    announceChange(topics.org(organizationId).team);
    await refetch();
  }, [organizationId, refetch]);

  const removeMember = useCallback(async (memberId: string, justification: string) => {
    const response = await globalThis.fetch(`/api/admin/organizations/${organizationId}/members/${memberId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ justification }),
    });
    if (!response.ok) throw await failure(response);
    announceChange(topics.org(organizationId).team);
    await refetch();
  }, [organizationId, refetch]);

  return { data: r.data, loading: r.loading, error: r.error, refetch, updateMemberRole, removeMember };
}

export function useOrganizationWebsites(organizationId: string, live: ResourceLive = {}) {
  const r = useLiveResource<OrganizationWebsite[]>(`/api/admin/organizations/${organizationId}/websites`, [], listOf, { cadence: 'slow', topics: [topics.org(organizationId).websites], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

export function useOrganizationUsage(organizationId: string, live: ResourceLive = {}) {
  // PUSH-12: not relaxed. Pooled usage is written by any pooled org's builds, editor and section AI and fits, and the domains meter by domain moves; not all publish this org's usage.
  const r = useLiveResource<OrganizationUsage | null>(`/api/admin/organizations/${organizationId}/usage`, null, undefined, { cadence: 'slow', topics: [topics.org(organizationId).usage], relax: false, ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}
