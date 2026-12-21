'use client';

import { useEffect, useState } from 'react';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { topics } from '@/lib/live-topics';

/**
 * Reads /api/admin/logs/{audit,server} (lib/admin-logs). The previous hook
 * called /api/admin/logs/application and friends, which never existed.
 */

export type LogKind = 'audit' | 'server';

export interface AuditLogRow {
  id: string;
  performedAt: string;
  action: string;
  resourceType: string;
  resourceId: string;
  resourceName: string | null;
  changes: unknown;
  justification: string | null;
  status: string;
  errorMessage: string | null;
  performedBy: string;
  performer: { id: string; email: string; name: string | null } | null;
}

export interface ServerLogRow {
  id: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  stack: string | null;
  source: string;
  metadata: unknown;
  createdAt: string;
}

export interface LogPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Filter values are sent as query parameters; empty ones are left out. */
export type LogFilters = Record<string, string>;

/** LIVE-13: the logs follow new entries on the slow cadence (the queries are not small), on the same filters and page. */
export function useLogs<K extends LogKind>(kind: K, filters: LogFilters, page: number, live: ResourceLive = {}) {
  type Row = K extends 'audit' ? AuditLogRow : ServerLogRow;
  const query = new URLSearchParams(
    Object.entries({ ...filters, page: String(page) }).filter(([, v]) => v !== '')
  ).toString();
  const r = useLiveResource<{ data?: Row[]; pagination?: LogPagination | null } | null>(`/api/admin/logs/${kind}?${query}`, null, undefined, {
    cadence: 'slow',
    topics: [topics.admin.logs],
    ...live,
  });
  return {
    rows: r.data?.data ?? [],
    pagination: r.data?.pagination ?? null,
    loading: r.loading,
    error: r.error ? r.error.message : null,
    reload: r.refetch,
  };
}

export interface AuditActivityBucket {
  start: string;
  changes: number;
  views: number;
  failures: number;
}

export interface AuditFacet {
  value: string;
  count: number;
  user?: { id: string; email: string; name: string | null } | null;
}

/** GET /api/admin/logs/audit/summary (lib/audit-trail). */
export interface AuditSummary {
  totals: { total: number; failures: number; changes: number; views: number; people: number };
  latestAt: string | null;
  activity: { from: string; to: string; bucket: 'day' | 'week'; truncated: boolean; buckets: AuditActivityBucket[] };
  facets: { actions: AuditFacet[]; resourceTypes: AuditFacet[]; performers: AuditFacet[] };
}

/** GET /api/admin/logs/audit/[id]. */
export interface AuditEntryDetail {
  entry: AuditLogRow;
  related: { sameResource: AuditLogRow[]; samePerson: AuditLogRow[]; resourceCount: number; aroundMinutes: number };
}

const queryOf = (filters: LogFilters) => new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== '')).toString();

/** The audit trail's totals, activity and filter choices, for the filters in force. */
export function useAuditSummary(filters: LogFilters, live: ResourceLive = {}) {
  const query = queryOf(filters);
  const r = useLiveResource<AuditSummary | null>(`/api/admin/logs/audit/summary?${query}`, null, undefined, { cadence: 'slow', topics: [topics.admin.logs], ...live });
  return { data: r.data, error: r.error ? r.error.message : null, loading: r.loading };
}

/** One audit entry and what happened around it; null id loads nothing. */
export function useAuditEntry(id: string | null) {
  const [data, setData] = useState<AuditEntryDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!id) {
      setData(null);
      return;
    }
    let live = true;
    setLoading(true);
    setError(null);
    fetch(`/api/admin/logs/audit/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
        if (live) setData(body as AuditEntryDetail);
      })
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Failed to load the entry'))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [id]);

  return { data, error, loading };
}

export const auditExportUrl = (filters: LogFilters) => `/api/admin/logs/audit/export?${queryOf(filters)}`;
