'use client';

import { useCallback, useEffect, useState } from 'react';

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

export function useLogs<K extends LogKind>(kind: K, filters: LogFilters, page: number) {
  type Row = K extends 'audit' ? AuditLogRow : ServerLogRow;
  const [rows, setRows] = useState<Row[]>([]);
  const [pagination, setPagination] = useState<LogPagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const query = new URLSearchParams(
    Object.entries({ ...filters, page: String(page) }).filter(([, v]) => v !== '')
  ).toString();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/logs/${kind}?${query}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
      setRows(body.data ?? []);
      setPagination(body.pagination ?? null);
    } catch (err) {
      setRows([]);
      setPagination(null);
      setError(err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLoading(false);
    }
  }, [kind, query]);

  useEffect(() => {
    load();
  }, [load]);

  return { rows, pagination, loading, error, reload: load };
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
export function useAuditSummary(filters: LogFilters) {
  const [data, setData] = useState<AuditSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const query = queryOf(filters);

  useEffect(() => {
    let live = true;
    setLoading(true);
    fetch(`/api/admin/logs/audit/summary?${query}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
        if (live) {
          setData(body as AuditSummary);
          setError(null);
        }
      })
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Failed to load the summary'))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [query]);

  return { data, error, loading };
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
