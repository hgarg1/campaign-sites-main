'use client';

import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { topics } from '@/lib/live-topics';

export interface ServiceStatus {
  name: string;
  status: 'UP' | 'DOWN' | 'DEGRADED';
  /** PW-407: share of checks that passed over 24 hours; null where nothing is measured. */
  uptime: number | null; // percentage
  latency: number | null; // milliseconds
  /** Share of the service's items with a problem right now; null where it does not apply. */
  load: number | null; // percentage
  lastChecked: string;
  message?: string;
}

export interface SystemMetrics {
  timestamp: string;
  cpu: number; // percentage
  memory: number; // percentage
  diskIO: number; // MB/s
  networkIO: number; // MB/s
  databaseConnections: number;
  redisMemory: number; // MB
}

/** PW-211: percentiles over the last 24 hours; null where nothing is measured or nothing ran. */
export interface Percentiles {
  p50: number;
  p95: number;
  p99: number;
  count?: number;
}

export interface PerformanceMetrics {
  windowHours?: number;
  apiResponseTime: Percentiles | null;
  databaseQueryTime: Percentiles | null;
  workerJobTime: Percentiles | null;
  llmApiLatency: Percentiles | null;
}

export interface Alert {
  id: string;
  level: 'CRITICAL' | 'WARNING' | 'INFO';
  type: string;
  message: string;
  status: 'NEW' | 'ACKNOWLEDGED' | 'RESOLVED';
  triggeredAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  acknowledgedBy: string | null;
  resolvedBy: string | null;
  metadata?: Record<string, any>;
}

/**
 * LIVE-11: monitoring follows the platform without a reload. `autoRefresh:
 * false` keeps a hook to its first load; the old refresh intervals are kept in
 * the signatures for the callers, and the live cadence decides the timing.
 */
const listOf = <T,>(json: unknown): T[] => {
  const j = json as { data?: T[] } | T[];
  return (Array.isArray(j) ? j : j?.data ?? []) as T[];
};

// Hook for system health status
export function useSystemHealth(autoRefresh = true, _refreshInterval = 30000, enabled = true, live: ResourceLive = {}) {
  const r = useLiveResource<ServiceStatus[]>(enabled ? '/api/admin/monitoring/health' : null, [], listOf, { enabled: autoRefresh, topics: [topics.admin.monitoring], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

// Hook for system metrics over time
export function useSystemMetrics(timeRange: '1h' | '24h' | '7d' | '30d' = '24h', enabled = true, live: ResourceLive = {}) {
  const r = useLiveResource<{ data: SystemMetrics[]; note: string | null }>(
    enabled ? `/api/admin/monitoring/metrics?range=${timeRange}` : null,
    { data: [], note: null },
    (json) => {
      const j = json as { data?: unknown; note?: unknown };
      // Why there is no series, when the server says so (it collects none on serverless functions).
      return { data: Array.isArray(j?.data) ? (j.data as SystemMetrics[]) : [], note: typeof j?.note === 'string' ? j.note : null };
    },
    { cadence: 'slow', topics: [topics.admin.monitoring], ...live },
  );
  return { data: r.data.data, note: r.data.note, loading: r.loading, error: r.error, refetch: r.refetch };
}

// Hook for performance metrics
export function usePerformanceMetrics(autoRefresh = true, _refreshInterval = 60000, enabled = true, live: ResourceLive = {}) {
  const r = useLiveResource<PerformanceMetrics | null>(enabled ? '/api/admin/monitoring/performance' : null, null, undefined, { cadence: 'slow', enabled: autoRefresh, topics: [topics.admin.monitoring], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

// Hook for alerts
export function useAlerts(
  filters?: { status?: Alert['status']; level?: Alert['level'] },
  autoRefresh = true,
  _refreshInterval = 30000,
  enabled = true,
  live: ResourceLive = {},
) {
  const params = new URLSearchParams();
  if (filters?.status) params.append('status', filters.status);
  if (filters?.level) params.append('level', filters.level);
  const r = useLiveResource<Alert[]>(enabled ? `/api/admin/monitoring/alerts?${params.toString()}` : null, [], listOf, { enabled: autoRefresh, topics: [topics.admin.monitoring], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}
