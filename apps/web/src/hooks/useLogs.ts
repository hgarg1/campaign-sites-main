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
