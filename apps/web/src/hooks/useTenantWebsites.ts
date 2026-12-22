'use client';

import { useCallback, useState } from 'react';
import { announceChange } from '@/lib/live';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { responseError } from '@/lib/billing/refusal-client';
import { topics, wholeSite } from '@/lib/live-topics';

export interface TenantWebsite {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  status: 'DRAFT' | 'BUILDING' | 'AUDITING' | 'DEPLOYING' | 'PUBLISHED' | 'FAILED';
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Extended fields returned by API
  pageCount?: number;
  lastBuiltAt?: string | null;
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
}

export interface TenantWebsitePage {
  id: string;
  path: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantWebsiteIntegration {
  id: string;
  type: 'FUNDRAISING' | 'CRM' | 'EMAIL' | 'ANALYTICS';
  provider: string;
  isActive: boolean;
  config?: Record<string, string>;
  /** PW-402 */
  healthStatus?: string;
  healthMessage?: string | null;
  lastHealthAt?: string | null;
  /** PW-404 */
  webhookConfigured?: boolean;
  webhookIssuedAt?: string | null;
  webhookLastEventAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TenantWebsitesResponse {
  data: TenantWebsite[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
  };
}

interface UseTenantWebsitesOptions {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
}

/*
 * LIVE-9: each hook keeps its data current (lib/live/resource), quietly: no
 * loading flash on a refresh (the list used to poll with one). Changes made
 * here are announced so the person's other tabs follow.
 */
const list = <T,>(json: unknown): T[] => {
  const j = json as { data?: T[] } | T[];
  return (Array.isArray(j) ? j : j?.data ?? []) as T[];
};

export function useTenantWebsites(orgId: string, options: UseTenantWebsitesOptions = {}, live: ResourceLive = {}) {
  const { page: initialPage, pageSize: initialPageSize, status, search } = options;
  const [page, setPage] = useState(initialPage ?? 1);
  const pageSize = initialPageSize ?? 20;
  const params = new URLSearchParams({
    page: String(initialPage ?? page),
    pageSize: String(pageSize),
    ...(status && { status }),
    ...(search && { search }),
  });
  const r = useLiveResource<TenantWebsitesResponse | null>(`/api/tenant/${orgId}/websites?${params}`, null, undefined, { topics: [topics.org(orgId).websites], ...live });
  const { refetch } = r;

  const createWebsite = useCallback(
    async (payload: { name: string; slug: string; domain?: string }) => {
      const response = await globalThis.fetch(`/api/tenant/${orgId}/websites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json();
      announceChange(topics.org(orgId).websites, topics.org(orgId).usage);
      await refetch();
      return result;
    },
    [orgId, refetch],
  );

  return {
    data: r.data?.data ?? [],
    loading: r.loading,
    error: r.error,
    pagination: r.data?.pagination ?? { page, pageSize, total: 0 },
    refetch,
    createWebsite,
    setPage,
  };
}

/**
 * Sites this tab is deleting. Its own delete is not "deleted elsewhere": every view of the
 * site (the page and the website header around it) stays quiet while the page moves on.
 */
const deletingHere = new Set<string>();

export function useTenantWebsite(orgId: string, websiteId: string, live: ResourceLive = {}) {
  const base = `/api/tenant/${orgId}/websites/${websiteId}`;
  const topic = topics.site(websiteId).all;
  const { onGone } = live;
  const r = useLiveResource<TenantWebsite | null>(base, null, undefined, {
    // PUSH-12: the site itself, not its visitors' forms and wall (their own pages hear those).
    topics: wholeSite(websiteId),
    ...live,
    onGone: onGone && (() => {
      if (!deletingHere.has(websiteId)) onGone();
    }),
  });
  const { refetch, setData } = r;

  /** A POST that changes the site, then the site again. */
  const act = useCallback(
    async (path: string) => {
      const response = await globalThis.fetch(`${base}${path}`, { method: 'POST' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      announceChange(topic, topics.org(orgId).websites);
      await refetch();
    },
    [base, topic, orgId, refetch],
  );
  const triggerRebuild = useCallback(() => act('/rebuild'), [act]);
  const publish = useCallback(() => act('/publish'), [act]);
  const unpublish = useCallback(() => act('/unpublish'), [act]);

  const updateWebsite = useCallback(
    async (updates: Partial<TenantWebsite>) => {
      const response = await globalThis.fetch(base, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setData(await response.json());
      announceChange(topic, topics.org(orgId).websites);
    },
    [base, topic, orgId, setData],
  );

  const deleteWebsite = useCallback(async () => {
    deletingHere.add(websiteId);
    let response: Response;
    try {
      response = await globalThis.fetch(base, { method: 'DELETE' });
    } catch {
      deletingHere.delete(websiteId);
      throw new Error('Check your connection and try again.');
    }
    if (!response.ok) {
      deletingHere.delete(websiteId);
      // The server says why (a build running, a domain still attached): pass that on.
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? 'Something went wrong. Try again.');
    }
    announceChange(topic, topics.org(orgId).websites, topics.org(orgId).usage);
  }, [base, topic, orgId, websiteId]);

  return {
    data: r.data,
    loading: r.loading,
    error: r.error,
    refetch,
    reload: r.reload,
    triggerRebuild,
    updateWebsite,
    deleteWebsite,
    publish,
    unpublish,
    changedElsewhere: r.changedElsewhere,
    takeLatest: r.takeLatest,
  };
}

export function useTenantWebsitePages(orgId: string, websiteId: string, live: ResourceLive = {}) {
  const base = `/api/tenant/${orgId}/websites/${websiteId}/pages`;
  const r = useLiveResource<TenantWebsitePage[]>(base, [], list, { topics: [topics.site(websiteId).pages], ...live });
  const { refetch } = r;

  const updatePage = useCallback(
    async (pageId: string, updates: Partial<TenantWebsitePage>) => {
      const response = await globalThis.fetch(`${base}/${pageId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      announceChange(topics.site(websiteId).pages);
      await refetch();
    },
    [base, websiteId, refetch],
  );

  return { data: r.data, loading: r.loading, error: r.error, refetch, updatePage };
}

export function useTenantWebsiteIntegrations(orgId: string, websiteId: string, live: ResourceLive = {}) {
  const base = `/api/tenant/${orgId}/websites/${websiteId}/integrations`;
  const r = useLiveResource<TenantWebsiteIntegration[]>(base, [], list, { topics: [topics.site(websiteId).integrations], ...live });
  const { refetch } = r;

  /** BILL-8: keeps the server's message, and a plan refusal for the upgrade prompt. */
  const send = useCallback(
    async (url: string, init: RequestInit) => {
      const response = await globalThis.fetch(url, init);
      if (!response.ok) throw responseError(await response.json().catch(() => ({})), response.status);
      announceChange(topics.site(websiteId).integrations);
      await refetch();
    },
    [websiteId, refetch],
  );

  const createIntegration = useCallback(
    (payload: Omit<TenantWebsiteIntegration, 'id' | 'createdAt' | 'updatedAt'>) =>
      send(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
    [base, send],
  );
  const updateIntegration = useCallback(
    (integrationId: string, updates: Partial<TenantWebsiteIntegration>) =>
      send(`${base}/${integrationId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates) }),
    [base, send],
  );
  const deleteIntegration = useCallback((integrationId: string) => send(`${base}/${integrationId}`, { method: 'DELETE' }), [base, send]);

  return { data: r.data, loading: r.loading, error: r.error, refetch, createIntegration, updateIntegration, deleteIntegration };
}
