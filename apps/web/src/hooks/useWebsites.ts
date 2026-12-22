'use client';

import { useCallback, useRef, useState } from 'react';
import { announceChange } from '@/lib/live';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { topics, wholeSite } from '@/lib/live-topics';

export interface Website {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  status: 'DRAFT' | 'BUILDING' | 'AUDITING' | 'DEPLOYING' | 'PUBLISHED' | 'FAILED';
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  organization: {
    id: string;
    name: string;
    slug: string;
  };
  owner: {
    id: string;
    name: string | null;
    email: string;
  };
  /** Detail only (read live): how the renderer serves the site. ARCHIVED shows "This campaign has ended". */
  mode?: 'NORMAL' | 'MAINTENANCE' | 'SUSPENDED' | 'ARCHIVED';
  archivedAt?: string | null;
}

export interface WebsitePage {
  id: string;
  path: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebsiteIntegration {
  id: string;
  type: 'FUNDRAISING' | 'CRM' | 'EMAIL' | 'ANALYTICS';
  provider: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface WebsitesResponse {
  data: Website[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
  };
}

interface UseWebsitesOptions {
  page?: number;
  pageSize?: number;
  status?: string;
  organizationId?: string;
  search?: string;
}

/** LIVE-11: every admin website hook follows changes made elsewhere (a build, a tenant, another admin). */
const listOf = <T,>(json: unknown): T[] => {
  const j = json as { data?: T[] } | T[];
  return (Array.isArray(j) ? j : j?.data ?? []) as T[];
};

// The lists and details read the admin snapshot (8 queries a build), so they refresh on the slow
// cadence; an announced change still refreshes them at once.
export function useWebsites(options: UseWebsitesOptions = {}, live: ResourceLive = {}) {
  const { page: initialPage, pageSize: initialPageSize, status, organizationId, search } = options;
  const [page, setPage] = useState(initialPage ?? 1);
  const pageSize = initialPageSize ?? 20;
  const params = new URLSearchParams({
    page: String(initialPage ?? page),
    pageSize: String(pageSize),
    ...(status && { status }),
    ...(organizationId && { organizationId }),
    ...(search && { search }),
  });
  const r = useLiveResource<WebsitesResponse | null>(`/api/admin/websites?${params}`, null, undefined, { cadence: 'slow', topics: [topics.admin.websites], ...live });
  return {
    data: r.data?.data ?? [],
    loading: r.loading,
    error: r.error,
    pagination: r.data?.pagination ?? { page, pageSize, total: 0 },
    refetch: r.refetch,
    setPage,
  };
}

export function useWebsite(websiteId: string, live: ResourceLive = {}) {
  // Fast while a build runs is the page's choice (live.cadence); the default follows it calmly.
  const r = useLiveResource<Website | null>(`/api/admin/websites/${websiteId}`, null, undefined, { cadence: 'slow', topics: [...wholeSite(websiteId), topics.admin.websites], ...live });
  const { refetch } = r;
  // The owning organization's tenant pages list the site (its websites list, usage).
  const orgTopics = r.data?.organization?.id ? [topics.org(r.data.organization.id).websites, topics.org(r.data.organization.id).usage] : [];
  const orgTopicsRef = useRef(orgTopics);
  orgTopicsRef.current = orgTopics;

  /** Starts a provisioning run (PW-212). A refusal throws with the server's message (quota, budget, a run in progress). */
  const triggerRebuild = useCallback(
    async (justification: string): Promise<{ runId: string; publishes: boolean }> => {
      const response = await globalThis.fetch(`/api/admin/websites/${websiteId}/rebuild`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ justification }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === 'string' ? result.error : `HTTP ${response.status}`);
      }
      announceChange(topics.site(websiteId).build, topics.admin.websites, ...orgTopicsRef.current);
      await refetch();
      return { runId: result.runId, publishes: result.publishes === true };
    },
    [websiteId, refetch]
  );

  /** Archives the website (DELETE is a soft delete): the justification goes into the audit log. */
  const deleteWebsite = useCallback(
    async (justification: string) => {
      const response = await globalThis.fetch(`/api/admin/websites/${websiteId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ justification }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === 'string' ? result.error : `HTTP ${response.status}`);
      }
      announceChange(topics.site(websiteId).all, topics.admin.websites, ...orgTopicsRef.current);
      await refetch();
      return { rendererPurged: result.rendererPurged !== false };
    },
    [websiteId, refetch]
  );

  return { data: r.data, loading: r.loading, error: r.error, refetch, triggerRebuild, deleteWebsite };
}

export function useWebsitePages(websiteId: string, live: ResourceLive = {}) {
  const r = useLiveResource<WebsitePage[]>(`/api/admin/websites/${websiteId}/pages`, [], listOf, { topics: [topics.site(websiteId).pages], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

export function useWebsiteIntegrations(websiteId: string, live: ResourceLive = {}) {
  const r = useLiveResource<WebsiteIntegration[]>(`/api/admin/websites/${websiteId}/integrations`, [], listOf, { topics: [topics.site(websiteId).integrations], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}
