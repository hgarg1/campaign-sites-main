'use client';

import { motion } from 'framer-motion';
import { WebsitePage } from '@/hooks/useWebsites';
import { PageLoading } from '@/components/ui/Skeleton';

interface WebsitePagesProps {
  pages: WebsitePage[];
  loading: boolean;
}

export function WebsitePagesSection({ pages, loading }: WebsitePagesProps) {
  if (loading) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <PageLoading />
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: 0.2 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <h3 className="text-lg font-semibold text-gray-900 mb-4">Pages ({pages.length})</h3>
      
      <div className="space-y-3">
        {pages.map((page, index) => (
          <motion.div
            key={page.id}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.2, delay: Math.min(index, 6) * 0.04 }}
            className="flex items-center justify-between p-3 sm:p-4 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium text-gray-900 break-words">{page.title}</p>
              <p className="text-sm text-gray-600 font-mono break-all">{page.path}</p>
              <p className="text-xs text-gray-500 mt-1">
                Updated {new Date(page.updatedAt).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            </div>
          </motion.div>
        ))}

        {pages.length === 0 && (
          <div className="text-center py-8 text-gray-500">
            No pages found
          </div>
        )}
      </div>
    </motion.div>
  );
}
