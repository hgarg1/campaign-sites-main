'use client';

import { useCallback } from 'react';
import { announceChange } from '@/lib/live';
import { useLiveResource, type ResourceLive } from '@/lib/live/resource';
import { topics } from '@/lib/live-topics';

// Email Configuration Types
/** GET /api/admin/settings/email: Resend delivery status (read-only; set by environment variables). */
export interface EmailDeliverySettings {
  provider: 'resend';
  configured: boolean;
  from: string | null;
  missing: string[];
}

/** The sign-in and password rules (lib/security-config), as the settings API shows them. */
export interface SecurityConfigValues {
  password: {
    minLength: number;
    requireUppercase: boolean;
    requireLowercase: boolean;
    requireNumber: boolean;
    requireSpecial: boolean;
    expiryDays: number;
    historyCount: number;
  };
  session: { maxAgeDays: number };
  attempts: { windowMinutes: number; loginPerEmailAndIp: number; loginPerEmail: number; changePasswordPerAccount: number };
}

/** GET and PUT /api/admin/settings/security. */
export interface SecuritySettingsView {
  config: SecurityConfigValues;
  defaults: SecurityConfigValues;
  bounds: Record<string, [number, number]>;
  requirements: string[];
  always: { sessionEndsWhen: string[]; password: string[] };
  updatedAt: string | null;
  updatedBy: string | null;
  canEdit: boolean;
}

// Hook for email configuration. LIVE-11: follows changes made elsewhere (shown, not edited here).
export function useEmailSettings(live: ResourceLive = {}) {
  const r = useLiveResource<EmailDeliverySettings | null>('/api/admin/settings/email', null, undefined, { cadence: 'slow', topics: [topics.admin.settings], ...live });

  const testEmail = useCallback(async (recipientEmail: string) => {
    const response = await globalThis.fetch('/api/admin/settings/email/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipientEmail }),
    });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string; details?: string } | null;
      throw new Error(body?.details ?? body?.error ?? `HTTP ${response.status}`);
    }

    return response.json();
  }, []);

  return { data: r.data, loading: r.loading, error: r.error, testEmail, refetch: r.refetch };
}

// Hook for the sign-in and password rules: read them, and save a change with a reason.
// LIVE-11: a change another admin saves shows here; under edits (live.hold) it is held aside.
export function useSecuritySettings(enabled = true, live: ResourceLive = {}) {
  const r = useLiveResource<SecuritySettingsView | null>(enabled ? '/api/admin/settings/security' : null, null, undefined, { cadence: 'slow', topics: [topics.admin.settings], ...live });
  const { setData } = r;

  /** Saves; resolves to null, or the server's message when it refused. */
  const save = useCallback(async (config: SecurityConfigValues, justification: string): Promise<string | null> => {
    const response = await globalThis.fetch('/api/admin/settings/security', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config, justification }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return (body as { error?: string }).error ?? `HTTP ${response.status}`;
    setData(body as SecuritySettingsView);
    announceChange(topics.admin.settings);
    return null;
  }, [setData]);

  return { data: r.data, loading: r.loading, error: r.error, refetch: r.refetch, save, changedElsewhere: r.changedElsewhere, takeLatest: r.takeLatest };
}
