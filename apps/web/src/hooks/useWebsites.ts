'use client';

import { useEffect, useState, useCallback } from 'react';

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

export function useWebsites(options: UseWebsitesOptions = {}) {
  const pollingIntervalMs = 15000;
  const {
    page: initialPage,
    pageSize: initialPageSize,
    status,
    organizationId,
    search,
  } = options;

  const [data, setData] = useState<Website[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [pagination, setPagination] = useState({
    page: initialPage ?? 1,
    pageSize: initialPageSize ?? 20,
    total: 0,
  });

  const fetchWebsites = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams({
        page: String(initialPage ?? pagination.page),
        pageSize: String(initialPageSize ?? pagination.pageSize),
        ...(status && { status }),
        ...(organizationId && { organizationId }),
        ...(search && { search }),
      });

      const response = await globalThis.fetch(`/api/admin/websites?${params}`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result: WebsitesResponse = await response.json();
      setData(result.data);
      setPagination(result.pagination);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, [initialPage, initialPageSize, status, organizationId, search, pagination.page, pagination.pageSize]);

  useEffect(() => {
    fetchWebsites();
  }, [fetchWebsites]);

  useEffect(() => {
    const interval = setInterval(() => {
      fetchWebsites();
    }, pollingIntervalMs);

    return () => clearInterval(interval);
  }, [fetchWebsites]);

  return {
    data,
    loading,
    error,
    pagination,
    refetch: fetchWebsites,
    setPage: (page: number) => {
      setPagination((prev) => ({ ...prev, page }));
    },
  };
}

export function useWebsite(websiteId: string) {
  const [data, setData] = useState<Website | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchWebsite = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/admin/websites/${websiteId}`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, [websiteId]);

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
      await fetchWebsite();
      return { runId: result.runId, publishes: result.publishes === true };
    },
    [websiteId, fetchWebsite]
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
      await fetchWebsite();
      return { rendererPurged: result.rendererPurged !== false };
    },
    [websiteId, fetchWebsite]
  );

  useEffect(() => {
    fetchWebsite();
  }, [fetchWebsite]);

  return {
    data,
    loading,
    error,
    refetch: fetchWebsite,
    triggerRebuild,
    deleteWebsite,
  };
}

export function useWebsitePages(websiteId: string) {
  const [data, setData] = useState<WebsitePage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchPages = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/admin/websites/${websiteId}/pages`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();
      setData(result.data || result);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, [websiteId]);

  useEffect(() => {
    fetchPages();
  }, [fetchPages]);

  return {
    data,
    loading,
    error,
    refetch: fetchPages,
  };
}

export function useWebsiteIntegrations(websiteId: string) {
  const [data, setData] = useState<WebsiteIntegration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchIntegrations = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/admin/websites/${websiteId}/integrations`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();
      setData(result.data || result);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, [websiteId]);

  useEffect(() => {
    fetchIntegrations();
  }, [fetchIntegrations]);

  return {
    data,
    loading,
    error,
    refetch: fetchIntegrations,
  };
}
