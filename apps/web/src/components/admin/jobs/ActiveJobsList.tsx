'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { BuildJob } from '@/hooks/useBuildJobs';
import { PageLoading } from '@/components/ui/Skeleton';

interface ActiveJobsListProps {
  jobs: BuildJob[];
  /** Every active stage, when the list shows only the first page of them. */
  total?: number;
  loading: boolean;
}

const statusColors = {
  PENDING: { bg: 'bg-gray-100', text: 'text-gray-800' },
  IN_PROGRESS: { bg: 'bg-blue-100', text: 'text-blue-800' },
  COMPLETED: { bg: 'bg-green-100', text: 'text-green-800' },
  FAILED: { bg: 'bg-red-100', text: 'text-red-800' },
  CANCELLED: { bg: 'bg-yellow-100', text: 'text-yellow-800' },
};

const stageLabels = {
  BUILDER: 'Builder',
  AUDITOR_1: 'Auditor 1',
  CICD_BUILDER: 'CI/CD Builder',
  AUDITOR_2: 'Auditor 2',
  DEPLOYMENT: 'Deployment',
  EDITOR: 'Editor AI',
};

export function ActiveJobsList({ jobs, total, loading }: ActiveJobsListProps) {
  if (loading) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Active Jobs</h3>
        <PageLoading />
      </div>
    );
  }

  const activeJobs = jobs.filter(job => job.status === 'PENDING' || job.status === 'IN_PROGRESS');

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: 0.3 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <h3 className="text-lg font-semibold text-gray-900 mb-4">
        Active Jobs ({Math.max(total ?? 0, activeJobs.length)})
      </h3>
      
      <div className="space-y-3">
        {activeJobs.map((job, index) => (
          <motion.div
            key={job.id}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.2, delay: Math.min(index, 6) * 0.04 }}
            className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 sm:p-4 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                <Link
                  href={`/admin/portal/websites/${job.websiteId}`}
                  className="font-medium text-gray-900 hover:text-blue-600 break-words"
                >
                  {job.website.name}
                </Link>
                <span className="text-xs text-gray-500">•</span>
                <span className="text-sm text-gray-600">{stageLabels[job.stage]}</span>
                {job.source === 'admin' && (
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800"
                    title={job.justification ? `Admin-initiated: ${job.justification}` : 'Admin-initiated'}
                  >
                    Admin
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 font-mono break-all">{job.id}</p>
              {job.startedAt && (
                <p className="text-xs text-gray-500 mt-1">
                  Started {new Date(job.startedAt).toLocaleTimeString('en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              )}
            </div>

            <div className="flex items-center gap-3 sm:shrink-0">
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                statusColors[job.status].bg
              } ${statusColors[job.status].text}`}>
                {job.status === 'IN_PROGRESS' && <span className="mr-1 animate-pulse">●</span>}
                {job.status.replace('_', ' ')}
              </span>
            </div>
          </motion.div>
        ))}

        {activeJobs.length === 0 && (
          <div className="text-center py-8 text-gray-500">
            No active jobs at the moment
          </div>
        )}
      </div>
    </motion.div>
  );
}
