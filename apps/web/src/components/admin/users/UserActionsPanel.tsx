'use client';

import { motion } from 'framer-motion';
import { useState } from 'react';
import { useUser } from '@/hooks/useUsers';
import { useToast } from '../shared/ToastContext';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { useDialogs } from '@/components/ui/Dialogs';

interface UserActionsPanelProps {
  userId: string;
  userStatus: 'active' | 'suspended' | 'deleted';
  onRefresh?: () => void;
}

type ReasonAction = 'suspend' | 'unsuspend' | 'delete';

const COPY: Record<ReasonAction, { title: string; body: string; button: string; busy: string; done: string; doneBody: string }> = {
  suspend: {
    title: 'Suspend User',
    body: 'The user is signed out everywhere at once and cannot sign in until unsuspended.',
    button: 'Suspend',
    busy: 'Suspending...',
    done: 'User suspended',
    doneBody: 'They are signed out and cannot sign in until unsuspended.',
  },
  unsuspend: {
    title: 'Unsuspend User',
    body: 'The user will be able to sign in again.',
    button: 'Unsuspend',
    busy: 'Restoring...',
    done: 'User unsuspended',
    doneBody: 'They can sign in again.',
  },
  delete: {
    title: '⚠️ Delete User',
    body: 'The account is signed out and can no longer sign in. Its data is kept (soft delete); it appears under the Deleted status filter.',
    button: 'Delete',
    busy: 'Deleting...',
    done: 'User deleted',
    doneBody: 'The account can no longer sign in.',
  },
};

export function UserActionsPanel({ userId, userStatus, onRefresh }: UserActionsPanelProps) {
  const dialogs = useDialogs();
  const { suspendUser, unsuspendUser, resetPassword, deleteUser } = useUser(userId);
  const { success, error } = useToast();
  const { hasPermission } = useSystemAdminPermissions();

  const [pending, setPending] = useState<ReasonAction | null>(null);
  const [reason, setReason] = useState('');
  const [loadingAction, setLoadingAction] = useState<string | null>(null);

  const canDelete = hasPermission('system_admin_portal:users:delete');
  const canSuspend = hasPermission('system_admin_portal:users:suspend');
  const canUnsuspend = hasPermission('system_admin_portal:users:unsuspend');
  const canResetPassword = hasPermission('system_admin_portal:users:password_reset');

  const runWithReason = async (action: ReasonAction) => {
    setLoadingAction(action);
    try {
      const justification = reason.trim();
      if (action === 'suspend') await suspendUser(justification);
      else if (action === 'unsuspend') await unsuspendUser(justification);
      else await deleteUser(justification);
      success(COPY[action].done, COPY[action].doneBody);
      setPending(null);
      setReason('');
      onRefresh?.();
    } catch (err) {
      error(`Failed to ${action} user`, err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoadingAction(null);
    }
  };

  if (userStatus === 'deleted') {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <h3 className="text-lg font-bold text-gray-900 mb-2">Actions</h3>
        <p className="text-sm text-gray-600">This account is deleted. There are no actions available for it.</p>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: 0.3 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <h3 className="text-lg font-bold text-gray-900 mb-4">Actions</h3>

      <div className="space-y-3">
        {/* Reset Password */}
        <button type="button"
          disabled={loadingAction === 'resetPassword' || !canResetPassword}
          title={!canResetPassword ? 'No permission to reset passwords' : ''}
          onClick={async () => {
            if (await dialogs.confirm({ title: 'Send a password reset email?', body: 'They get a link to choose a new password. Their current password keeps working until they do.', emoji: '🔑', tone: 'info', confirmLabel: 'Send email' })) {
              setLoadingAction('resetPassword');
              try {
                await resetPassword();
                success('Password reset email sent', 'The user will receive a reset link shortly');
                onRefresh?.();
              } catch (err) {
                error('Failed to send reset email', err instanceof Error ? err.message : 'Unknown error');
              } finally {
                setLoadingAction(null);
              }
            }
          }}
          className="w-full px-4 py-3 text-left font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors border border-blue-200 flex items-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span>{loadingAction === 'resetPassword' ? '⏳' : '🔐'}</span>
          {loadingAction === 'resetPassword' ? 'Sending...' : 'Reset Password'}
        </button>

        {/* Suspend/Unsuspend */}
        {userStatus === 'active' ? (
          <button type="button"
            disabled={loadingAction !== null || !canSuspend}
            title={!canSuspend ? 'No permission to suspend users' : ''}
            onClick={() => setPending('suspend')}
            className="w-full px-4 py-3 text-left font-medium text-yellow-700 bg-yellow-50 rounded-lg hover:bg-yellow-100 transition-colors border border-yellow-200 flex items-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>⛔</span>
            Suspend User
          </button>
        ) : (
          <button type="button"
            disabled={loadingAction !== null || !canUnsuspend}
            title={!canUnsuspend ? 'No permission to unsuspend users' : ''}
            onClick={() => setPending('unsuspend')}
            className="w-full px-4 py-3 text-left font-medium text-green-700 bg-green-50 rounded-lg hover:bg-green-100 transition-colors border border-green-200 flex items-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>✅</span>
            Unsuspend User
          </button>
        )}

        {/* Delete */}
        <button type="button"
          disabled={loadingAction !== null || !canDelete}
          onClick={() => setPending('delete')}
          title={!canDelete ? 'No permission to delete users' : ''}
          className="w-full px-4 py-3 text-left font-medium text-red-700 bg-red-50 rounded-lg hover:bg-red-100 transition-colors border border-red-200 flex items-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span>🗑️</span>
          Delete User
        </button>
      </div>

      {/* Confirmation with the reason the audit log records */}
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
              {COPY[pending].title}
            </h4>
            <p className="text-gray-600 mb-4">{COPY[pending].body}</p>

            <label htmlFor="user-action-reason" className="block text-sm font-medium text-gray-700 mb-1">
              Reason (recorded in the audit log) *
            </label>
            <textarea
              id="user-action-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-4 py-2 rounded border border-gray-300 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 mb-1"
              rows={3}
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
                onClick={() => runWithReason(pending)}
                disabled={loadingAction !== null || reason.trim().length < 10}
                className={`flex-1 px-4 py-2 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                  pending === 'delete'
                    ? 'bg-red-600 hover:bg-red-700'
                    : pending === 'suspend'
                      ? 'bg-yellow-600 hover:bg-yellow-700'
                      : 'bg-green-600 hover:bg-green-700'
                }`}
              >
                {loadingAction === pending ? COPY[pending].busy : COPY[pending].button}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </motion.div>
  );
}
