'use client';

import { liveJson, useLiveRefresh } from '@/lib/live';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { AdminLayout } from '@/components/admin/shared';
import { topics } from '@/lib/live-topics';

export default function EmailPortalPage() {
  const [stats, setStats] = useState<{
    totalTemplates: number;
    activeTemplates: number;
    sentLast7Days: number;
    failedLast7Days: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const response = await fetch('/api/admin/email/stats');
        if (!response.ok) {
          throw new Error('Failed to fetch email stats');
        }
        const data = await response.json();
        setStats(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load stats');
      } finally {
        setLoading(false);
      }
    };

    fetchStats();
  }, []);
  // LIVE-13: sends and failures as they happen.
  useLiveRefresh(
    async (signal) => {
      setStats(await liveJson<NonNullable<typeof stats>>(await fetch('/api/admin/email/stats', { cache: 'no-store', signal })));
      setError(null);
    },
    { enabled: !loading, cadence: 'slow', topics: [topics.admin.email] },
  );

  // There is no /email/send-test or /email/settings page (the settings card said
  // "Coming Soon"); test sends live on each template's page, so the card goes there.
  const features = [
    {
      title: 'Email Templates',
      description: 'Browse templates, turn them on or off, and preview them',
      href: '/admin/portal/email/templates',
      icon: '📧',
      color: 'bg-blue-50 text-blue-600',
      stat: stats?.activeTemplates ?? '-',
      statLabel: 'Active Templates',
    },
    {
      title: 'Send a Test Email',
      description: 'Open a template, fill in its variables and send yourself a test',
      href: '/admin/portal/email/templates',
      icon: '✉️',
      color: 'bg-green-50 text-green-600',
      stat: stats?.sentLast7Days ?? '-',
      statLabel: 'Template emails sent (7 days)',
    },
  ];

  return (
    <AdminLayout title="Email Management" subtitle="Manage email templates">
      <div>
        {/* Error State */}
        {error && (
          <div className="mb-8 rounded-lg bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Quick Stats */}
        {stats && !loading && (
          <div className="mb-12 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
              <p className="text-sm font-medium text-gray-600">Total Templates</p>
              <p className="mt-2 text-3xl font-bold text-gray-900">
                {stats.totalTemplates}
              </p>
            </div>
            <div className="rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
              <p className="text-sm font-medium text-gray-600">Active Templates</p>
              <p className="mt-2 text-3xl font-bold text-gray-900">
                {stats.activeTemplates}
              </p>
            </div>
            <div className="rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
              <p className="text-sm font-medium text-gray-600">Sent / failed (last 7 days)</p>
              <p className="mt-2 text-3xl font-bold text-gray-900">
                {stats.sentLast7Days}
                <span className={`ml-2 text-lg font-semibold ${stats.failedLast7Days ? 'text-red-600' : 'text-gray-400'}`}>
                  / {stats.failedLast7Days}
                </span>
              </p>
              <p className="mt-1 text-xs text-gray-500">All template emails, tests included</p>
            </div>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="mb-12 grid grid-cols-1 gap-4 md:grid-cols-3">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="skeleton h-32 rounded-lg" />
            ))}
          </div>
        )}

        {/* Features Grid */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {features.map((feature) => (
            <Link key={feature.title} href={feature.href}>
              <div className="group h-full rounded-lg border border-gray-200 bg-white p-4 sm:p-6 transition duration-200 hover:border-gray-300 hover:shadow-floating">
                <div
                  className={`inline-flex rounded-lg ${feature.color} p-3 transition-transform group-hover:scale-110 text-2xl`}
                >
                  {feature.icon}
                </div>

                <h2 className="mt-4 text-lg font-semibold text-gray-900">
                  {feature.title}
                </h2>
                <p className="mt-2 text-sm text-gray-600">{feature.description}</p>

                {/* Stat */}
                <div className="mt-6 border-t border-gray-200 pt-4">
                  <p className="text-sm font-medium text-gray-900">{feature.stat}</p>
                  <p className="text-xs text-gray-500">{feature.statLabel}</p>
                </div>

                {/* Link Arrow */}
                <div className="mt-4 flex items-center gap-2 text-sm font-medium text-blue-600 transition-transform group-hover:translate-x-1">
                  View →
                </div>
              </div>
            </Link>
          ))}
        </div>

        {/* Info Section */}
        <div className="mt-12 rounded-lg bg-blue-50 p-4 sm:p-6">
          <h3 className="font-semibold text-blue-900">About Email Management</h3>
          <p className="mt-2 text-sm text-blue-800">
            Platform emails (password resets, invitations, notifications) are sent from these
            templates. An inactive template is not sent at all. Turning a template on or off and
            sending a test are recorded in the audit log.
          </p>
        </div>
      </div>
    </AdminLayout>
  );
}
