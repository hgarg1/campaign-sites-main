'use client';

import { useCallback } from 'react';
import { announceChange } from '@/lib/live';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { responseError } from '@/lib/billing/refusal-client';
import type { PlanUsage } from '@/lib/billing/plan-usage';
import { topics } from '@/lib/live-topics';

export interface WebhookLogEntry {
  id: string;
  url: string;
  eventType: string;
  statusCode: number | null;
  success: boolean;
  durationMs: number;
  createdAt: string;
}

export interface TenantOrg {
  id: string;
  name: string;
  slug: string;
  whiteLabel: boolean;
  customDomain: string | null;
  memberCount: number;
  websiteCount: number;
  storageUsedMb: number;
  status: 'active' | 'suspended';
  branding: {
    primaryColor?: string;
    logoUrl?: string;
    faviconUrl?: string;
  } | null;
  createdAt: string;
  newWebsitesThisMonth?: number;
  newWebsitesLastMonth?: number;
  websiteGrowth?: number | null;
  memberGrowth?: number | null;
}

export interface TenantMember {
  id: string;
  userId: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  user: { id: string; name: string | null; email: string };
  joinedAt: string;
  customRoleId?: string | null;
  customRole?: { id: string; name: string; color: string } | null;
}

/** PW-408: one month of an org's usage (lib/usage). */
export interface MonthUsage {
  month: string;
  runs: number;
  buildStages: number;
  editorActions: number;
  llmCalls: number;
  llmCostUsd: number;
  storageBytes: number;
  bandwidthBytes: number | null;
  computedAt: string;
}

export interface TenantUsage {
  month: string;
  current: MonthUsage;
  history: MonthUsage[];
  /** BILL-5: the plan beside what the org has used (lib/billing/plan-usage). */
  limits: PlanUsage | null;
}

export interface TenantIntegration {
  id: string;
  type: 'FUNDRAISING' | 'CRM' | 'EMAIL' | 'ANALYTICS';
  provider: string;
  isActive: boolean;
  config: Record<string, string>;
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

interface FundraisingTotals {
  donations: number;
  grossCents: number;
  refundedCents: number;
  reversals: number;
  missingAmounts: number;
}

export interface TenantAnalytics {
  totalVisitors: null;
  conversionRate: null;
  fundraising: {
    windowDays: number;
    totals: FundraisingTotals;
    byWebsite: Array<FundraisingTotals & { websiteId: string; websiteName: string }>;
    unattributed: FundraisingTotals;
  } | null;
  totalBuilds: number;
  completedBuilds: number;
  successRate: number;
  recentBuilds: Array<{
    id: string;
    status: string;
    websiteId: string;
    websiteName: string;
    createdAt: string;
  }>;
}

export interface TenantSettings {
  name: string;
  slug: string;
  description: string | null;
  /** The organization's own primary, or null when it has none (the portal then uses its party's, or the platform blue). */
  primaryColor: string | null;
  logoUrl: string | null;
  faviconUrl: string | null;
  customDomain: string | null;
  notifyOnBuildComplete: boolean;
  notifyOnBuildFailed: boolean;
  notifyOnTeamChanges: boolean;
  /** PW-209: publish a release as soon as an approver approves it. */
  autoPublishOnApproval?: boolean;
  webhookUrl: string | null;
  webhookLog?: WebhookLogEntry[];
  // Extended fields
  whiteLabel?: boolean;
  plan?: string;
  branding?: {
    primaryColor?: string;
    secondaryColor?: string;
    logoUrl?: string | null;
    faviconUrl?: string | null;
  };
  notifications?: {
    builds?: boolean;
    errors?: boolean;
    team?: boolean;
    publish?: boolean;
    webhookUrl?: string | null;
  };
}

/*
 * LIVE-9: each hook keeps its data current (lib/live/resource): loaded once,
 * then refreshed quietly while the page is visible. A form built on the data
 * passes `{ hold: dirty }` so a change made elsewhere is held aside, not typed
 * over. A change made here is announced, so the person's other tabs follow.
 */
const list = <T,>(json: unknown): T[] => {
  const j = json as { data?: T[] } | T[];
  return (Array.isArray(j) ? j : j?.data ?? []) as T[];
};

export function useTenantOrg(orgId: string, live: ResourceLive = {}) {
  // PUSH-12: also its team and websites: the answer carries their counts.
  const r = useLiveResource<TenantOrg | null>(`/api/tenant/${orgId}`, null, undefined, { topics: [topics.org(orgId).profile, topics.org(orgId).team, topics.org(orgId).websites], ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch, changedElsewhere: r.changedElsewhere, takeLatest: r.takeLatest };
}

export function useTenantMembers(orgId: string, live: ResourceLive = {}) {
  const r = useLiveResource<TenantMember[]>(`/api/tenant/${orgId}/members`, [], list, { topics: [topics.org(orgId).team], ...live });
  const { refetch } = r;

  const updateMemberRole = useCallback(
    async (memberId: string, role: 'OWNER' | 'ADMIN' | 'MEMBER') => {
      const response = await globalThis.fetch(`/api/tenant/${orgId}/members/${memberId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      announceChange(topics.org(orgId).team);
      await refetch();
    },
    [orgId, refetch],
  );

  const removeMember = useCallback(
    async (memberId: string) => {
      const response = await globalThis.fetch(`/api/tenant/${orgId}/members/${memberId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      announceChange(topics.org(orgId).team);
      await refetch();
    },
    [orgId, refetch],
  );

  return { data: r.data, loading: r.loading, error: r.error, refetch, updateMemberRole, removeMember };
}

export function useTenantUsage(orgId: string, live: ResourceLive = {}) {
  // Slow: the usage report measures storage and counts (LIVE-12).
  // PUSH-12: not relaxed. Pooled usage is written by any pooled org's builds, editor and section AI and fits, and the domains meter by domain moves; not all publish this org's usage.
  const r = useLiveResource<TenantUsage | null>(`/api/tenant/${orgId}/usage`, null, undefined, { cadence: 'slow', topics: [topics.org(orgId).usage], relax: false, ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

export function useTenantIntegrations(orgId: string, live: ResourceLive = {}) {
  const r = useLiveResource<TenantIntegration[]>(`/api/tenant/${orgId}/integrations`, [], list, { topics: [topics.org(orgId).integrations], ...live });
  const { refetch } = r;

  /** BILL-8: keeps the server's message, and a plan refusal for the upgrade prompt. */
  const send = useCallback(
    async (url: string, init: RequestInit) => {
      const response = await globalThis.fetch(url, init);
      if (!response.ok) throw responseError(await response.json().catch(() => ({})), response.status);
      announceChange(topics.org(orgId).integrations);
      await refetch();
    },
    [orgId, refetch],
  );

  const createIntegration = useCallback(
    (payload: Omit<TenantIntegration, 'id' | 'createdAt' | 'updatedAt'>) =>
      send(`/api/tenant/${orgId}/integrations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
    [orgId, send],
  );
  const deleteIntegration = useCallback((integrationId: string) => send(`/api/tenant/${orgId}/integrations/${integrationId}`, { method: 'DELETE' }), [orgId, send]);
  const toggleIntegration = useCallback(
    (integrationId: string, isActive: boolean) =>
      send(`/api/tenant/${orgId}/integrations/${integrationId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive }) }),
    [orgId, send],
  );

  return { data: r.data, loading: r.loading, error: r.error, refetch, createIntegration, deleteIntegration, toggleIntegration };
}

export function useTenantAnalytics(orgId: string, live: ResourceLive = {}) {
  // Aggregates: the slow cadence (plan, L1).
  const r = useLiveResource<TenantAnalytics | null>(`/api/tenant/${orgId}/analytics`, null, undefined, { cadence: 'slow', ...live });
  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch };
}

export function useTenantSettings(orgId: string, live: ResourceLive = {}) {
  const r = useLiveResource<TenantSettings | null>(`/api/tenant/${orgId}/settings`, null, undefined, { topics: [topics.org(orgId).settings], ...live });
  const { setData } = r;

  const updateSettings = useCallback(
    async (updates: Partial<TenantSettings>) => {
      const response = await globalThis.fetch(`/api/tenant/${orgId}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setData(await response.json());
      announceChange(topics.org(orgId).settings, topics.org(orgId).profile);
    },
    [orgId, setData],
  );

  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch, updateSettings, changedElsewhere: r.changedElsewhere, takeLatest: r.takeLatest };
}
