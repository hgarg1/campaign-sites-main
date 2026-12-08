'use client';

import { motion } from 'framer-motion';
import { EngagementMetric } from '@/hooks/useAnalytics';

interface EngagementDashboardProps {
  data: EngagementMetric[];
  loading: boolean;
}

/**
 * Totals now, and how many were added in the last 30 days against the 30
 * before. A change is shown only where the table records when a row was
 * created and the earlier period had any; otherwise there is nothing honest to compare.
 */
export function EngagementDashboard({ data, loading }: EngagementDashboardProps) {
  if (loading) {
    return <div className="skeleton h-96 rounded-lg" />;
  }

  if (!data || !Array.isArray(data) || data.length === 0) {
    return <div className="text-center py-8 text-gray-600">No engagement data available</div>;
  }

  const trendClass = (trend: number | null) =>
    trend === null ? 'text-gray-500' : trend >= 0 ? 'text-green-700' : 'text-red-700';

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {data.map((metric, index) => (
          <motion.div
            key={metric.metric}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(index, 6) * 0.04 }}
            className="bg-white rounded-lg p-4 border border-gray-200"
          >
            <div className="text-sm font-medium text-gray-600 truncate">{metric.metric}</div>
            <div className="text-2xl font-bold text-gray-900 mt-2">{metric.value.toLocaleString()}</div>
            {metric.last30 === null ? (
              <div className="text-xs mt-2 text-gray-500">No creation date recorded, so no period comparison</div>
            ) : (
              <div className="text-xs mt-2 text-gray-600">
                {metric.last30} new in the last 30 days, {metric.prior30} in the 30 before
                <span className={`ml-1 font-semibold ${trendClass(metric.trend)}`}>
                  {metric.trend === null ? '' : `(${metric.trend >= 0 ? '+' : ''}${metric.trend.toFixed(1)}%)`}
                </span>
              </div>
            )}
          </motion.div>
        ))}
      </div>
      <div className="flex justify-end">
        <a
          href="/api/admin/analytics/export?kind=engagement"
          className="px-3 py-1.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
        >
          Download CSV
        </a>
      </div>
    </motion.div>
  );
}
