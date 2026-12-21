import { useEffect } from 'react';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { useToast } from '@/components/admin/shared/ToastContext';
import { topics } from '@/lib/live-topics';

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

/**
 * LIVE-11: analytics follow new activity on the slow cadence. A first load that
 * fails is a toast, as before; a quiet refresh that fails only shows in the
 * indicator and keeps the figures shown.
 */
function useAnalytic<T>(url: string, initial: T, what: string, enabled: boolean, live: ResourceLive) {
  const { error: showError } = useToast();
  const r = useLiveResource<T>(enabled ? url : null, initial, undefined, { cadence: 'slow', topics: [topics.admin.analytics], ...live });
  const message = r.error?.message ?? null;
  useEffect(() => {
    if (message) showError('Error', `Failed to load ${what}: ${message}`);
  }, [message, what, showError]);
  return { data: r.data, loading: r.loading, error: message, refetch: r.refetch };
}

export function useGrowthMetrics(enabled = true, live: ResourceLive = {}) {
  return useAnalytic<GrowthStats | null>('/api/admin/analytics/growth', null, 'growth metrics', enabled, live);
}

export function useUsageAnalytics(enabled = true, live: ResourceLive = {}) {
  return useAnalytic<UsageStats | null>('/api/admin/analytics/usage', null, 'usage analytics', enabled, live);
}

export function useEngagementMetrics(enabled = true, live: ResourceLive = {}) {
  return useAnalytic<EngagementMetric[]>('/api/admin/analytics/engagement', [], 'engagement metrics', enabled, live);
}

export function useCostAnalytics(period: 'day' | 'week' | 'month' | 'year' = 'month', enabled = true, live: ResourceLive = {}) {
  return useAnalytic<CostBreakdown | null>(`/api/admin/analytics/costs?period=${period}`, null, 'cost analytics', enabled, live);
}
