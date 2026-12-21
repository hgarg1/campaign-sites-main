'use client';

import { motion } from 'framer-motion';
import { UsageStats } from '@/hooks/useAnalytics';

interface UsageAnalyticsProps {
  data: UsageStats | null;
  loading: boolean;
}

const formatDuration = (seconds: number | null) =>
  seconds === null ? '—' : seconds < 90 ? `${seconds.toFixed(0)}s` : `${(seconds / 60).toFixed(1)}m`;

/**
 * Figures over the last 14 days, from build jobs, model-call logs and each
 * user's latest sign-in. Nothing here is estimated: a day with no finished
 * job has no success rate or build time, and shows a dash.
 */
export function UsageAnalytics({ data, loading }: UsageAnalyticsProps) {
  if (loading) {
    return <div className="skeleton h-96 rounded-lg" />;
  }

  if (!data || data.days.length === 0) {
    return <div className="text-center py-8 text-gray-600">No usage data available</div>;
  }

  const { days, totals, signedIn } = data;

  const metrics = [
    {
      label: 'Signed in, last 24h',
      value: signedIn.last24h.toLocaleString(),
      note: `${signedIn.last7d} in 7 days · ${signedIn.last30d} in 30`,
      color: 'text-blue-600',
      bgColor: 'bg-blue-50',
    },
    {
      label: 'Model calls',
      value: totals.modelCalls.toLocaleString(),
      note: 'last 14 days',
      color: 'text-green-600',
      bgColor: 'bg-green-50',
    },
    {
      label: 'Build jobs',
      value: totals.buildJobs.toLocaleString(),
      note: 'last 14 days',
      color: 'text-purple-600',
      bgColor: 'bg-purple-50',
    },
    {
      label: 'Avg build time',
      value: formatDuration(totals.averageBuildTime),
      note: totals.averageBuildTime === null ? 'no completed job' : 'jobs completed in 14 days',
      color: 'text-orange-600',
      bgColor: 'bg-orange-50',
    },
    {
      label: 'Success rate',
      value: totals.successRate === null ? '—' : `${totals.successRate}%`,
      note: totals.successRate === null ? 'no finished job' : 'of jobs finished, 14 days',
      color: 'text-cyan-600',
      bgColor: 'bg-cyan-50',
    },
  ];

  const maxCalls = Math.max(1, ...days.map((d) => d.modelCalls));

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="text-sm text-gray-600">
          Sign-ins count each user&apos;s latest sign-in only, so they are shown for windows ending now, not per day.
        </p>
        <a
          href="/api/admin/analytics/export?kind=usage"
          className="inline-flex min-h-11 items-center sm:min-h-0 sm:inline shrink-0 px-3 py-1.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
        >
          Download CSV
        </a>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {metrics.map((metric, index) => (
          <motion.div
            key={metric.label}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(index, 6) * 0.04 }}
            className={`${metric.bgColor} rounded-lg p-4 border border-gray-200`}
          >
            <div className="text-xs font-medium text-gray-600 truncate">{metric.label}</div>
            <div className={`${metric.color} text-xl font-bold mt-1 truncate`}>{metric.value}</div>
            <div className="text-xs mt-2 text-gray-500">{metric.note}</div>
          </motion.div>
        ))}
      </div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.3 }}
        className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6"
      >
        <h3 className="text-lg font-semibold mb-4">Activity (last 7 days)</h3>
        <div className="space-y-4">
          {days.slice(-7).map((day) => (
            <div key={day.date} className="border-b border-gray-100 pb-4 last:border-0">
              <div className="flex items-center justify-between mb-2 gap-2">
                <div className="text-sm font-medium shrink-0">{new Date(`${day.date}T00:00:00`).toLocaleDateString()}</div>
                <div className="text-sm text-gray-600 truncate">
                  {day.buildJobs} job{day.buildJobs === 1 ? '' : 's'} · avg {formatDuration(day.averageBuildTime)}
                </div>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-gradient-to-r from-blue-500 to-green-500 h-full rounded-full transition duration-300"
                  style={{ width: `${(day.modelCalls / maxCalls) * 100}%` }}
                />
              </div>
              <div className="text-xs text-gray-500 mt-1">
                {day.modelCalls.toLocaleString()} model calls •{' '}
                {day.successRate === null ? 'no finished jobs' : `${day.successRate}% of finished jobs succeeded`}
              </div>
            </div>
          ))}
        </div>
      </motion.div>
    </motion.div>
  );
}
