'use client';

import { motion } from 'framer-motion';
import { useState } from 'react';
import { useToast } from '../shared/ToastContext';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';

/** What a bulk action did: how many succeeded, and why each failure failed. */
export type BulkResult = { succeeded: number; failed: Array<{ userId: string; reason: string }> };

type BulkAction = 'suspend' | 'unsuspend' | 'delete';

interface BulkActionsToolbarProps {
  selectedCount: number;
  selectedUserIds?: string[];
  onSuspend?: (userIds: string[], justification: string) => Promise<BulkResult>;
  onUnsuspend?: (userIds: string[], justification: string) => Promise<BulkResult>;
  onDelete?: (userIds: string[], justification: string) => Promise<BulkResult>;
  onExport?: (userIds: string[]) => void;
  onClearSelection?: () => void;
}

const COPY: Record<BulkAction, { title: string; done: string; body: string; button: string; busy: string }> = {
  suspend: {
    title: 'Suspend',
    done: 'suspended',
    body: 'Suspended users are signed out at once and cannot sign in until unsuspended.',
    button: 'Suspend',
    busy: 'Suspending...',
  },
  unsuspend: {
    title: 'Unsuspend',
    done: 'unsuspended',
    body: 'Unsuspended users can sign in again.',
    button: 'Unsuspend',
    busy: 'Restoring...',
  },
  delete: {
    title: 'Delete',
    done: 'deleted',
    body: 'Deleted accounts are signed out and can no longer sign in. Their data is kept (soft delete).',
    button: 'Delete',
    busy: 'Deleting...',
  },
};

export function BulkActionsToolbar({
  selectedCount,
  selectedUserIds = [],
  onSuspend,
  onUnsuspend,
  onDelete,
  onExport,
  onClearSelection,
}: BulkActionsToolbarProps) {
  const { success, error } = useToast();
  const { hasPermission } = useSystemAdminPermissions();
  const [loadingAction, setLoadingAction] = useState<BulkAction | null>(null);
  const [pending, setPending] = useState<BulkAction | null>(null);
  const [justification, setJustification] = useState('');

  const canDelete = hasPermission('system_admin_portal:users:delete');
  const canSuspend = hasPermission('system_admin_portal:users:suspend');
  const canUnsuspend = hasPermission('system_admin_portal:users:unsuspend');

  if (selectedCount === 0) return null;

  const run = async (action: BulkAction) => {
    const handler = action === 'suspend' ? onSuspend : action === 'unsuspend' ? onUnsuspend : onDelete;
    if (!handler) return;
    setLoadingAction(action);
    try {
      const result = await handler(selectedUserIds, justification.trim());
      const copy = COPY[action];
      if (result.succeeded > 0) {
        success(`Users ${copy.done}`, `${result.succeeded} user(s) ${copy.done}`);
      }
      if (result.failed.length > 0) {
        const reasons = Array.from(new Set(result.failed.map((f) => f.reason))).join('; ');
        error(`${result.failed.length} user(s) not ${copy.done}`, reasons);
      }
      setPending(null);
      setJustification('');
      if (result.failed.length === 0) onClearSelection?.();
    } catch (err) {
      error(`Failed to ${action} users`, err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.2 }}
        className="sticky top-0 z-40 mb-4 bg-blue-50 border border-blue-200 rounded-lg p-3 sm:p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-blue-900">
              {selectedCount} selected
            </span>
            <button type="button"
              onClick={onClearSelection}
              className="min-h-11 sm:min-h-0 px-1 sm:px-0 text-xs text-blue-600 hover:text-blue-700 underline"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Suspend */}
          <button type="button"
            disabled={loadingAction !== null || !canSuspend}
            title={!canSuspend ? 'No permission to suspend users' : ''}
            onClick={() => setPending('suspend')}
            className="px-4 py-2 text-sm font-medium text-yellow-700 bg-yellow-50 rounded-lg hover:bg-yellow-100 transition-colors border border-yellow-200 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>{loadingAction === 'suspend' ? '⏳' : '⛔'}</span>
            {loadingAction === 'suspend' ? 'Suspending...' : 'Suspend'}
          </button>

          {/* Unsuspend */}
          <button type="button"
            disabled={loadingAction !== null || !canUnsuspend}
            title={!canUnsuspend ? 'No permission to unsuspend users' : ''}
            onClick={() => setPending('unsuspend')}
            className="px-4 py-2 text-sm font-medium text-green-700 bg-green-50 rounded-lg hover:bg-green-100 transition-colors border border-green-200 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>{loadingAction === 'unsuspend' ? '⏳' : '✅'}</span>
            {loadingAction === 'unsuspend' ? 'Restoring...' : 'Unsuspend'}
          </button>

          {/* Export */}
          <button type="button"
            disabled={loadingAction !== null}
            onClick={() => onExport?.(selectedUserIds)}
            className="px-4 py-2 text-sm font-medium text-blue-700 bg-blue-100 rounded-lg hover:bg-blue-200 transition-colors border border-blue-300 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>📊</span>
            Export
          </button>

          {/* Delete */}
          <button type="button"
            disabled={loadingAction !== null || !canDelete}
            onClick={() => setPending('delete')}
            title={!canDelete ? 'No permission to delete users' : ''}
            className="px-4 py-2 text-sm font-medium text-red-700 bg-red-50 rounded-lg hover:bg-red-100 transition-colors border border-red-200 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>🗑️</span>
            Delete
          </button>
        </div>
      </motion.div>

      {/* Confirmation, with the reason the audit log records */}
      {pending && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={() => loadingAction === null && setPending(null)}
        >
          <motion.div
            initial={{ scale: 0.9 }}
            animate={{ scale: 1 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-lg p-4 sm:p-6 max-w-md w-full mx-4"
          >
            <h4 className={`text-lg font-bold mb-4 ${pending === 'delete' ? 'text-red-600' : 'text-gray-900'}`}>
              {COPY[pending].title} {selectedCount} user(s)?
            </h4>
            <p className="text-gray-600 mb-4">{COPY[pending].body}</p>
            <label htmlFor="bulk-justification" className="block text-sm font-medium text-gray-700 mb-1">
              Reason (recorded in the audit log) *
            </label>
            <textarea
              id="bulk-justification"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              rows={3}
              className="w-full px-3 py-2 rounded border border-gray-300 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 mb-1"
            />
            <p className="text-xs text-gray-500 mb-4">At least 10 characters.</p>

            <div className="flex gap-3">
              <button type="button"
                onClick={() => setPending(null)}
                disabled={loadingAction !== null}
                className="flex-1 px-4 py-2 text-gray-700 bg-gray-100 rounded hover:bg-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Cancel
              </button>
              <button type="button"
                onClick={() => run(pending)}
                disabled={loadingAction !== null || justification.trim().length < 10}
                className={`flex-1 px-4 py-2 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                  pending === 'delete' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {loadingAction === pending ? COPY[pending].busy : COPY[pending].button}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </>
  );
}
