'use client';

import { useCallback, useState } from 'react';
import { announceChange } from '@/lib/live';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { topics } from '@/lib/live-topics';

export interface BuildJob {
  id: string;
  websiteId: string;
  stage: 'BUILDER' | 'AUDITOR_1' | 'CICD_BUILDER' | 'AUDITOR_2' | 'DEPLOYMENT' | 'EDITOR';
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  website: {
    id: string;
    name: string;
    slug: string;
  };
  /** PW-212: the run, what started it and, for an admin-initiated run, the admin's reason. */
  runId?: string | null;
  source?: 'tenant' | 'create' | 'admin' | null;
  startedBy?: string | null;
  justification?: string | null;
  /** PW-211: what the stage's model calls cost, and the step attempt and release it produced. */
  costUsd?: number | null;
  attempt?: number;
  releaseId?: string | null;
  llmLogs?: LLMLog[];
  /** True when prompts and responses were left out because the admin lacks the logs permission. */
  contentRedacted?: boolean;
}

export interface LLMLog {
  id: string;
  buildJobId: string;
  provider: string;
  model: string;
  /** Null when redacted: see `redacted`. */
  prompt: string | null;
  response: string | null;
  /** 'permission': the admin lacks the logs permission; 'retention': the text was purged. */
  redacted?: 'permission' | 'retention' | null;
  stage?: string | null;
  tokenCount: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costUsd?: number | null;
  latency: number | null;
  error?: string | null;
  createdAt: string;
}

export interface QueueStatus {
  pending: number;
  inProgress: number;
  completedToday: number;
  failedToday: number;
  /** Mean stage duration, in minutes, of the stages completed today; null when none has. */
  averageCompletionTime: number | null;
  since?: string;
}

export interface ProviderStats {
  provider: string;
  model: string;
  status: 'active' | 'error';
  totalCalls: number;
  failedCalls?: number;
  totalTokens: number;
  totalCost: number;
  averageLatency: number | null;
  lastCallAt?: string | null;
  lastError: string | null;
}

export interface CostAnalytics {
  today: number;
  week: number;
  month: number;
  year: number;
  byProvider: {
    provider: string;
    cost: number;
  }[];
  byOrganization: {
    organizationId: string;
    organizationName: string;
    cost: number;
  }[];
}

interface BuildJobsResponse {
  data: BuildJob[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
  };
}

interface UseBuildJobsOptions {
  page?: number;
  pageSize?: number;
  status?: string;
  websiteId?: string;
}

/** LIVE-11: every admin job hook follows builds as they run, without a reload. */
const listOf = <T,>(json: unknown): T[] => {
  const j = json as { data?: T[] } | T[];
  return (Array.isArray(j) ? j : j?.data ?? []) as T[];
};

export function useBuildJobs(options: UseBuildJobsOptions = {}, live: ResourceLive = {}) {
  const { page: initialPage, pageSize: initialPageSize, status, websiteId } = options;
  const [page, setPage] = useState(initialPage ?? 1);
  const pageSize = initialPageSize ?? 20;
  const params = new URLSearchParams({
    page: String(initialPage ?? page),
    pageSize: String(pageSize),
    ...(status && { status }),
    ...(websiteId && { websiteId }),
  });
  const r = useLiveResource<BuildJobsResponse | null>(`/api/admin/jobs?${params}`, null, undefined, {
    topics: websiteId ? [topics.site(websiteId).build, topics.admin.jobs] : [topics.admin.jobs],
    ...live,
  });
  return {
    data: r.data?.data ?? [],
    loading: r.loading,
    error: r.error,
    pagination: r.data?.pagination ?? { page, pageSize, total: 0 },
    refetch: r.refetch,
    setPage,
  };
}

export function useBuildJob(jobId: string, live: ResourceLive = {}) {
  const r = useLiveResource<BuildJob | null>(`/api/admin/jobs/${jobId}`, null, undefined, { cadence: 'fast', topics: [topics.admin.jobs], ...live });
  const { refetch } = r;

  const cancelJob = useCallback(async () => {
    const response = await globalThis.fetch(`/api/admin/jobs/${jobId}/cancel`, { method: 'POST' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // The site's build panels (both portals) show the cancelled run at once.
    const site = r.data?.websiteId;
    announceChange(topics.admin.jobs, ...(site ? [topics.site(site).build] : []));
    await refetch();
  }, [jobId, refetch, r.data?.websiteId]);

  return { data: r.data, loading: r.loading, error: r.error, refetch, cancelJob };
}

export function useQueueStatus(live: ResourceLive = {}) {
  const r = useLiveResource<QueueStatus | null>('/api/admin/jobs/queue-status', null, undefined, { topics: [topics.admin.jobs], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

export function useProviderStats(live: ResourceLive = {}) {
  const r = useLiveResource<ProviderStats[]>('/api/admin/llm/providers', [], listOf, { cadence: 'slow', ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

export function useCostAnalytics(live: ResourceLive = {}) {
  const r = useLiveResource<CostAnalytics | null>('/api/admin/llm/costs', null, undefined, { cadence: 'slow', ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

export function useLLMLogs(websiteId: string, live: ResourceLive = {}) {
  // Slow: the list carries the calls' full text; a build started in this browser refreshes it at once.
  const r = useLiveResource<LLMLog[]>(`/api/admin/websites/${websiteId}/llm-logs`, [], listOf, { cadence: 'slow', topics: [topics.site(websiteId).build], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}
