'use client';

import { motion } from 'framer-motion';
import { useState } from 'react';
import type { EmailDeliverySettings } from '@/hooks/useSettings';
import { useToast } from '../shared/ToastContext';
import { SectionLoading } from '@/components/ui/Skeleton';

interface EmailDeliveryPanelProps {
  settings: EmailDeliverySettings | null;
  loading: boolean;
  onTest: (email: string) => Promise<unknown>;
}

/**
 * Email goes out through Resend. Its key and sender address are environment
 * variables (RESEND_API_KEY, EMAIL_FROM) set in Vercel, so this panel shows
 * them and sends a test, but does not edit them.
 */
export function EmailDeliveryPanel({ settings, loading, onTest }: EmailDeliveryPanelProps) {
  const { showToast } = useToast();
  const [testing, setTesting] = useState(false);
  const [testEmail, setTestEmail] = useState('');

  const handleTest = async () => {
    if (!testEmail) return;
    try {
      setTesting(true);
      await onTest(testEmail);
      showToast('success', 'Test email sent', `Sent to ${testEmail}`);
      setTestEmail('');
    } catch (error) {
      showToast('error', 'Failed to send test email', error instanceof Error ? error.message : undefined);
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-8">
        <SectionLoading />
      </div>
    );
  }

  const configured = settings?.configured ?? false;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h3 className="text-lg font-semibold text-gray-900">Email delivery</h3>
          <p className="text-sm text-gray-600 mt-1">Sent through Resend. Configured with environment variables in Vercel.</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
            configured ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'
          }`}
        >
          {configured ? 'Configured' : 'Not configured'}
        </span>
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="font-medium text-gray-700">Provider</dt>
          <dd className="text-gray-900 mt-1">Resend</dd>
        </div>
        <div>
          <dt className="font-medium text-gray-700">Sender (EMAIL_FROM)</dt>
          <dd className="text-gray-900 mt-1 break-all">{settings?.from ?? <span className="text-gray-500">Not set</span>}</dd>
        </div>
      </dl>

      {!configured && settings && settings.missing.length > 0 && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          No email can be sent until {settings.missing.map((name) => <code key={name} className="mx-0.5 font-mono">{name}</code>)}{' '}
          {settings.missing.length === 1 ? 'is' : 'are'} set for this environment in Vercel and the app is redeployed.
        </p>
      )}

      <div className="pt-4 mt-6 border-t border-gray-200">
        <label htmlFor="email-delivery-test" className="block text-sm font-medium text-gray-700 mb-3">
          Send a test email
        </label>
        <div className="flex gap-3">
          <input
            id="email-delivery-test"
            type="email"
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            placeholder="you@example.com"
            className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
          <button
            type="button"
            onClick={handleTest}
            disabled={testing || !testEmail || !configured}
            className="px-6 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-lg font-medium transition-colors"
          >
            {testing ? 'Sending...' : 'Send Test'}
          </button>
        </div>
      </div>
    </motion.div>
  );
}
