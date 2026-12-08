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

/** GET /api/admin/settings/security: the rules sign-in enforces (lib/security-settings), read-only. */
export type { EnforcedSecuritySettings } from '@/lib/security-settings';
import type { EnforcedSecuritySettings } from '@/lib/security-settings';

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

// Hook for the enforced security rules (read-only)
export function useSecuritySettings(enabled = true) {
  const [data, setData] = useState<EnforcedSecuritySettings | null>(null);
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

  return { data, loading, error, refetch: fetchSettings };
}
