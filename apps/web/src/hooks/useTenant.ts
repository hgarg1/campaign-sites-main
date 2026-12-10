'use client';

import { useEffect, useState, useCallback } from 'react';
import { responseError } from '@/lib/billing/refusal-client';
import type { PlanUsage } from '@/lib/billing/plan-usage';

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

export function useTenantOrg(orgId: string) {
  const [data, setData] = useState<TenantOrg | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchOrg = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/tenant/${orgId}`);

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
  }, [orgId]);

  useEffect(() => {
    fetchOrg();
  }, [fetchOrg]);

  return { data, loading, error, refetch: fetchOrg };
}

export function useTenantMembers(orgId: string) {
  const [data, setData] = useState<TenantMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchMembers = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/tenant/${orgId}/members`);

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
  }, [orgId]);

  const updateMemberRole = useCallback(
    async (memberId: string, role: 'OWNER' | 'ADMIN' | 'MEMBER') => {
      try {
        const response = await globalThis.fetch(`/api/tenant/${orgId}/members/${memberId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role }),
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        await fetchMembers();
      } catch (err) {
        throw err instanceof Error ? err : new Error('Unknown error');
      }
    },
    [orgId, fetchMembers]
  );

  const removeMember = useCallback(
    async (memberId: string) => {
      try {
        const response = await globalThis.fetch(`/api/tenant/${orgId}/members/${memberId}`, {
          method: 'DELETE',
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        await fetchMembers();
      } catch (err) {
        throw err instanceof Error ? err : new Error('Unknown error');
      }
    },
    [orgId, fetchMembers]
  );

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  return { data, loading, error, refetch: fetchMembers, updateMemberRole, removeMember };
}

export function useTenantUsage(orgId: string) {
  const [data, setData] = useState<TenantUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchUsage = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/tenant/${orgId}/usage`);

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
  }, [orgId]);

  useEffect(() => {
    fetchUsage();
  }, [fetchUsage]);

  return { data, loading, error, refetch: fetchUsage };
}

export function useTenantIntegrations(orgId: string) {
  const [data, setData] = useState<TenantIntegration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchIntegrations = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/tenant/${orgId}/integrations`);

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
  }, [orgId]);

  const createIntegration = useCallback(
    async (payload: Omit<TenantIntegration, 'id' | 'createdAt' | 'updatedAt'>) => {
      try {
        const response = await globalThis.fetch(`/api/tenant/${orgId}/integrations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        // BILL-8: keep the server's message, and a plan refusal for the upgrade prompt.
        if (!response.ok) throw responseError(await response.json().catch(() => ({})), response.status);

        await fetchIntegrations();
      } catch (err) {
        throw err instanceof Error ? err : new Error('Unknown error');
      }
    },
    [orgId, fetchIntegrations]
  );

  const deleteIntegration = useCallback(
    async (integrationId: string) => {
      try {
        const response = await globalThis.fetch(`/api/tenant/${orgId}/integrations/${integrationId}`, {
          method: 'DELETE',
        });

        if (!response.ok) throw responseError(await response.json().catch(() => ({})), response.status);

        await fetchIntegrations();
      } catch (err) {
        throw err instanceof Error ? err : new Error('Unknown error');
      }
    },
    [orgId, fetchIntegrations]
  );

  const toggleIntegration = useCallback(
    async (integrationId: string, isActive: boolean) => {
      try {
        const response = await globalThis.fetch(`/api/tenant/${orgId}/integrations/${integrationId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive }),
        });

        // BILL-8: keep the server's message, and a plan refusal for the upgrade prompt.
        if (!response.ok) throw responseError(await response.json().catch(() => ({})), response.status);

        await fetchIntegrations();
      } catch (err) {
        throw err instanceof Error ? err : new Error('Unknown error');
      }
    },
    [orgId, fetchIntegrations]
  );

  useEffect(() => {
    fetchIntegrations();
  }, [fetchIntegrations]);

  return {
    data,
    loading,
    error,
    refetch: fetchIntegrations,
    createIntegration,
    deleteIntegration,
    toggleIntegration,
  };
}

export function useTenantAnalytics(orgId: string) {
  const [data, setData] = useState<TenantAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchAnalytics = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/tenant/${orgId}/analytics`);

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
  }, [orgId]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  return { data, loading, error, refetch: fetchAnalytics };
}

export function useTenantSettings(orgId: string) {
  const [data, setData] = useState<TenantSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch(`/api/tenant/${orgId}/settings`);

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
  }, [orgId]);

  const updateSettings = useCallback(
    async (updates: Partial<TenantSettings>) => {
      try {
        const response = await globalThis.fetch(`/api/tenant/${orgId}/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates),
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const result = await response.json();
        setData(result);
      } catch (err) {
        throw err instanceof Error ? err : new Error('Unknown error');
      }
    },
    [orgId]
  );

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  return { data, loading, error, refetch: fetchSettings, updateSettings };
}
