'use client';

import { useEffect, useState, useCallback } from 'react';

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

// Hook for email configuration
export function useEmailSettings() {
  const [data, setData] = useState<EmailDeliverySettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await globalThis.fetch('/api/admin/settings/email');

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

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  return { data, loading, error, testEmail, refetch: fetchSettings };
}

// Hook for the sign-in and password rules: read them, and save a change with a reason.
export function useSecuritySettings(enabled = true) {
  const [data, setData] = useState<SecuritySettingsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await globalThis.fetch('/api/admin/settings/security');
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      setData(await response.json());
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) fetchSettings();
  }, [fetchSettings, enabled]);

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
    return null;
  }, []);

  return { data, loading, error, refetch: fetchSettings, save };
}
