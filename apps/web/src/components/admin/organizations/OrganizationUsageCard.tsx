'use client';

import { motion } from 'framer-motion';
import { OrganizationUsage } from '@/hooks/useOrganizations';
import { PageLoading } from '@/components/ui/Skeleton';
import { formatBytes, formatUsd, monthLabel } from '@/lib/usage-format';

interface OrganizationUsageProps {
  usage: OrganizationUsage | null;
  loading: boolean;
}

export function OrganizationUsageCard({ usage, loading }: OrganizationUsageProps) {
  if (loading) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <PageLoading />
      </div>
    );
  }

  if (!usage) {
    return null;
  }

  const c = usage.current;
  const last = usage.history[0];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: 0.3 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <h3 className="text-lg font-semibold text-gray-900 mb-1">Usage</h3>
      <p className="text-xs text-gray-500 mb-4">{monthLabel(c.month)} so far{last ? `; ${monthLabel(last.month)}: ${last.runs} builds, ${formatUsd(last.llmCostUsd)} AI` : ''}</p>

      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="bg-blue-50 p-3 sm:p-4 rounded-lg">
          <p className="text-sm text-blue-600 font-medium mb-1">Site builds</p>
          <p className="text-2xl font-bold text-blue-900">{c.runs.toLocaleString()}</p>
        </div>

        <div className="bg-purple-50 p-3 sm:p-4 rounded-lg">
          <p className="text-sm text-purple-600 font-medium mb-1">Editor AI requests</p>
          <p className="text-2xl font-bold text-purple-900">{c.editorActions.toLocaleString()}</p>
        </div>

        <div className="bg-green-50 p-3 sm:p-4 rounded-lg">
          <p className="text-sm text-green-600 font-medium mb-1">Media stored</p>
          <p className="text-2xl font-bold text-green-900">{formatBytes(c.storageBytes)}</p>
        </div>

        <div className="bg-orange-50 p-3 sm:p-4 rounded-lg">
          <p className="text-sm text-orange-600 font-medium mb-1">AI cost</p>
          <p className="text-2xl font-bold text-orange-900">{formatUsd(c.llmCostUsd)}</p>
          <p className="text-xs text-orange-700">{c.llmCalls.toLocaleString()} model calls</p>
        </div>
      </div>
    </motion.div>
  );
}
