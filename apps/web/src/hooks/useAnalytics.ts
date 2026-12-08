import { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/components/admin/shared/ToastContext';

// Types
export interface GrowthMetric {
  date: string;
  users: number;
  organizations: number;
  websites: number;
}

/** New records in the last 30 days against the 30 before; a change is null when there is nothing to compare with. */
export interface GrowthStats {
  usersGrowth: number | null;
  organizationsGrowth: number | null;
  websitesGrowth: number | null;
  periods?: Record<'users' | 'organizations' | 'websites', { last30: number; prior30: number }>;
  metrics: GrowthMetric[];
}

export interface UsageDay {
  date: string;
  /** Model calls recorded that day. */
  modelCalls: number;
  buildJobs: number;
  /** Mean measured duration of jobs that completed that day, in seconds; null when none did. */
  averageBuildTime: number | null;
  /** Share of that day's finished jobs that completed; null when none finished. */
  successRate: number | null;
}

export interface UsageStats {
  days: UsageDay[];
  /** The same over the whole window. */
  totals: Omit<UsageDay, 'date'>;
  /** Users whose latest sign-in falls in each window ending now. */
  signedIn: { last24h: number; last7d: number; last30d: number };
}

export interface EngagementMetric {
  metric: string;
  value: number;
  /** New in the last 30 days and the 30 before; null where no creation time is recorded. */
  last30: number | null;
  prior30: number | null;
  trend: number | null;
}

export interface CostBreakdown {
  totalCost: number;
  period: 'day' | 'week' | 'month' | 'year';
  byOrganization: { organizationId: string; organizationName: string; cost: number }[];
  byUser: { userId: string; userName: string; cost: number }[];
  byWebsite: { websiteId: string; websiteName: string; cost: number }[];
  byProvider: { provider: string; cost: number }[]; // LLM providers
  /** Hosting and database spend; null until it is measured (only model calls are, today). */
  infrastructure: number | null;
  since?: string;
}

// Growth Metrics Hook
export function useGrowthMetrics(enabled = true) {
  const [data, setData] = useState<GrowthStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { error: showError } = useToast();

  useEffect(() => {
    if (enabled) fetchGrowthMetrics();
  }, [enabled]);

  const fetchGrowthMetrics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/analytics/growth', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch growth metrics');
      const result = await response.json();
      setData(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      showError('Error', `Failed to load growth metrics: ${message}`);
    } finally {
      setLoading(false);
    }
  }, [showError]);

  return { data, loading, error, refetch: fetchGrowthMetrics };
}

// Usage Analytics Hook
export function useUsageAnalytics(enabled = true) {
  const [data, setData] = useState<UsageStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { error: showError } = useToast();

  useEffect(() => {
    if (enabled) fetchUsageAnalytics();
  }, [enabled]);

  const fetchUsageAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/analytics/usage', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch usage analytics');
      const result = await response.json();
      setData(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      showError('Error', `Failed to load usage analytics: ${message}`);
    } finally {
      setLoading(false);
    }
  }, [showError]);

  return { data, loading, error, refetch: fetchUsageAnalytics };
}

// Engagement Metrics Hook
export function useEngagementMetrics(enabled = true) {
  const [data, setData] = useState<EngagementMetric[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { error: showError } = useToast();

  useEffect(() => {
    if (enabled) fetchEngagementMetrics();
  }, [enabled]);

  const fetchEngagementMetrics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/analytics/engagement', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch engagement metrics');
      const result = await response.json();
      setData(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      showError('Error', `Failed to load engagement metrics: ${message}`);
    } finally {
      setLoading(false);
    }
  }, [showError]);

  return { data, loading, error, refetch: fetchEngagementMetrics };
}

// Cost Analytics Hook
export function useCostAnalytics(period: 'day' | 'week' | 'month' | 'year' = 'month', enabled = true) {
  const [data, setData] = useState<CostBreakdown | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { error: showError } = useToast();

  useEffect(() => {
    if (enabled) fetchCostAnalytics();
  }, [period, enabled]);

  const fetchCostAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/analytics/costs?period=${period}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch cost analytics');
      const result = await response.json();
      setData(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      showError('Error', `Failed to load cost analytics: ${message}`);
    } finally {
      setLoading(false);
    }
  }, [period, showError]);

  return { data, loading, error, refetch: fetchCostAnalytics };
}
