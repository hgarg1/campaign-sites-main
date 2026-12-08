'use client';

import { useEffect, useState, useCallback } from 'react';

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

// Hook for system health status
export function useSystemHealth(autoRefresh = true, refreshInterval = 30000, enabled = true) {
  const [data, setData] = useState<ServiceStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchHealth = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch('/api/admin/monitoring/health');
      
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
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    fetchHealth();

    if (autoRefresh) {
      const interval = setInterval(() => {
        fetchHealth();
      }, refreshInterval);

      return () => clearInterval(interval);
    }
  }, [fetchHealth, autoRefresh, refreshInterval, enabled]);

  return {
    data,
    loading,
    error,
    refetch: fetchHealth,
  };
}

// Hook for system metrics over time
export function useSystemMetrics(timeRange: '1h' | '24h' | '7d' | '30d' = '24h', enabled = true) {
  const [data, setData] = useState<SystemMetrics[]>([]);
  /** Why there is no series, when the server says so (it collects none on serverless functions). */
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchMetrics = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/admin/monitoring/metrics?range=${timeRange}`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();
      setData(Array.isArray(result.data) ? result.data : []);
      setNote(typeof result.note === 'string' ? result.note : null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, [timeRange]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    fetchMetrics();
  }, [fetchMetrics, enabled]);

  return {
    data,
    note,
    loading,
    error,
    refetch: fetchMetrics,
  };
}

// Hook for performance metrics
export function usePerformanceMetrics(autoRefresh = true, refreshInterval = 60000, enabled = true) {
  const [data, setData] = useState<PerformanceMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchPerformance = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch('/api/admin/monitoring/performance');
      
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
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    fetchPerformance();

    if (!autoRefresh) {
      return;
    }

    const interval = setInterval(() => {
      fetchPerformance();
    }, refreshInterval);

    return () => clearInterval(interval);
  }, [fetchPerformance, autoRefresh, refreshInterval, enabled]);

  return {
    data,
    loading,
    error,
    refetch: fetchPerformance,
  };
}

// Hook for alerts
export function useAlerts(
  filters?: { status?: Alert['status']; level?: Alert['level'] },
  autoRefresh = true,
  refreshInterval = 30000,
  enabled = true
) {
  const [data, setData] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchAlerts = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams();
      if (filters?.status) params.append('status', filters.status);
      if (filters?.level) params.append('level', filters.level);

      const response = await globalThis.fetch(`/api/admin/monitoring/alerts?${params.toString()}`);
      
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
  }, [filters]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    fetchAlerts();

    if (!autoRefresh) {
      return;
    }

    const interval = setInterval(() => {
      fetchAlerts();
    }, refreshInterval);

    return () => clearInterval(interval);
  }, [fetchAlerts, autoRefresh, refreshInterval, enabled]);

  return {
    data,
    loading,
    error,
    refetch: fetchAlerts,
  };
}
