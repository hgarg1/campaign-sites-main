'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { Website } from '@/hooks/useWebsites';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';

interface WebsiteOverviewProps {
  website: Website;
  onTriggerRebuild: () => void;
  onDelete: () => void;
  rebuilding: boolean;
}

const statusColors = {
  DRAFT: { bg: 'bg-gray-100', text: 'text-gray-800' },
  BUILDING: { bg: 'bg-blue-100', text: 'text-blue-800' },
  AUDITING: { bg: 'bg-purple-100', text: 'text-purple-800' },
  DEPLOYING: { bg: 'bg-yellow-100', text: 'text-yellow-800' },
  PUBLISHED: { bg: 'bg-green-100', text: 'text-green-800' },
  FAILED: { bg: 'bg-red-100', text: 'text-red-800' },
};

export function WebsiteOverview({ website, onTriggerRebuild, onDelete, rebuilding }: WebsiteOverviewProps) {
  const { hasPermission } = useSystemAdminPermissions();
  
  const canRebuild = hasPermission('system_admin_portal:websites:write');
  const canDelete = hasPermission('system_admin_portal:websites:delete');
  const archived = website.mode === 'ARCHIVED';
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <div className="flex flex-col-reverse items-start gap-3 sm:flex-row sm:justify-between sm:gap-0 mb-6">
        <div className="min-w-0">
          <h3 className="text-xl sm:text-2xl font-bold text-gray-900 break-words">{website.name}</h3>
          <p className="text-gray-600 font-mono text-xs sm:text-sm mt-1 break-all">{website.slug}</p>
        </div>

        <span className={`inline-flex shrink-0 items-center px-3 py-1.5 rounded-full text-sm font-medium ${
          statusColors[website.status].bg
        } ${statusColors[website.status].text}`}>
          {website.status}
        </span>
      </div>

      {archived && (
        <div role="status" className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">Archived{website.archivedAt ? ` on ${new Date(website.archivedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}` : ''}</p>
          <p className="mt-0.5 text-amber-800">
            Visitors see “This campaign has ended”. Its pages, releases, submissions and domains are kept.
          </p>
        </div>
      )}
      {!archived && website.mode && website.mode !== 'NORMAL' && (
        <div role="status" className="mb-6 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-800">
          Served in {website.mode.toLowerCase()} mode, not its normal pages.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 mb-6">
        <div>
          <label className="text-sm font-medium text-gray-600">Organization</label>
          <Link
            href={`/admin/portal/organizations/${website.organization.id}`}
            className="text-gray-900 font-medium hover:text-blue-600 block mt-1 break-words"
          >
            {website.organization.name}
          </Link>
          <p className="text-gray-500 text-sm break-all">{website.organization.slug}</p>
        </div>

        <div>
          <label className="text-sm font-medium text-gray-600">Owner</label>
          <p className="text-gray-900 font-medium mt-1 break-words">{website.owner.name || 'Unnamed'}</p>
          <p className="text-gray-500 text-sm break-all">{website.owner.email}</p>
        </div>

        <div>
          <label className="text-sm font-medium text-gray-600">Created</label>
          <p className="text-gray-900 text-sm mt-1">
            {new Date(website.createdAt).toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
        </div>

        <div>
          <label className="text-sm font-medium text-gray-600">Last Updated</label>
          <p className="text-gray-900 text-sm mt-1">
            {new Date(website.updatedAt).toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
        </div>

        {website.publishedAt && (
          <div className="sm:col-span-2">
            <label className="text-sm font-medium text-gray-600">Published</label>
            <p className="text-gray-900 text-sm mt-1">
              {new Date(website.publishedAt).toLocaleDateString('en-US', {
                month: 'long',
                day: 'numeric',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-3 pt-4 sm:pt-6 border-t border-gray-200">
        <button type="button"
          onClick={onTriggerRebuild}
          disabled={rebuilding || !canRebuild}
          title={!canRebuild ? 'No permission to rebuild websites' : ''}
          className={`min-h-11 sm:min-h-0 px-5 sm:px-6 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors disabled:bg-gray-300 disabled:cursor-not-allowed ${
            rebuilding || !canRebuild ? 'opacity-50' : ''
          }`}
        >
          {rebuilding ? 'Rebuilding...' : 'Trigger Rebuild'}
        </button>

        {!archived && (
          <button type="button"
            onClick={onDelete}
            disabled={!canDelete}
            title={!canDelete ? 'No permission to archive websites' : 'Show visitors “This campaign has ended”; nothing is deleted'}
            className="min-h-11 sm:min-h-0 px-5 sm:px-6 py-2 bg-red-50 text-red-600 rounded-lg font-medium hover:bg-red-100 disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed transition-colors"
          >
            Archive Website
          </button>
        )}
      </div>
    </motion.div>
  );
}
