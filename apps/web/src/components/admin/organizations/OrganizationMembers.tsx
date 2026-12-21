'use client';

import { motion } from 'framer-motion';
import { useState } from 'react';
import { OrganizationMember } from '@/hooks/useOrganizations';
import { useToast } from '../shared/ToastContext';
import { ConfirmationModal } from '../../shared/ConfirmationModal';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { PageLoading } from '@/components/ui/Skeleton';

type Role = OrganizationMember['role'];

interface OrganizationMembersProps {
  members: OrganizationMember[];
  loading: boolean;
  onUpdateRole: (memberId: string, role: Role, justification: string) => Promise<void>;
  onRemoveMember: (memberId: string, justification: string) => Promise<void>;
}

const roleColors: Record<Role, { bg: string; text: string }> = {
  OWNER: { bg: 'bg-red-100', text: 'text-red-800' },
  ADMIN: { bg: 'bg-purple-100', text: 'text-purple-800' },
  MEMBER: { bg: 'bg-blue-100', text: 'text-blue-800' },
};

type Pending =
  | { kind: 'role'; member: OrganizationMember; role: Role }
  | { kind: 'remove'; member: OrganizationMember };

const who = (m: OrganizationMember) => m.user.name || m.user.email;

/**
 * The organization's OrganizationMember rows. A role change or removal asks
 * for a justification, which the server records in the audit log; the server
 * refuses to demote or remove the last owner, and that refusal is shown.
 */
export function OrganizationMembers({ members, loading, onUpdateRole, onRemoveMember }: OrganizationMembersProps) {
  const { showToast } = useToast();
  const { hasPermission } = useSystemAdminPermissions();
  const canManage = hasPermission('system_admin_portal:organizations:write');
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async (justification?: string) => {
    if (!pending) return;
    const reason = justification?.trim();
    if (!reason) {
      showToast('error', 'Nothing changed', 'Give a justification: it is recorded in the audit log.');
      return;
    }
    setBusy(true);
    try {
      if (pending.kind === 'role') {
        await onUpdateRole(pending.member.id, pending.role, reason);
        showToast('success', `${who(pending.member)} is now ${pending.role}`);
      } else {
        await onRemoveMember(pending.member.id, reason);
        showToast('success', `${who(pending.member)} was removed`);
      }
      setPending(null);
    } catch (error) {
      showToast('error', 'Nothing changed', error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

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
      transition={{ duration: 0.2, delay: 0.1 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <h3 className="text-lg font-semibold text-gray-900 mb-4">Members ({members.length})</h3>

      <div className="space-y-3">
        {members.map((member, index) => (
          <motion.div
            key={member.id}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.2, delay: Math.min(index, 6) * 0.04 }}
            className="flex flex-col gap-3 p-3 sm:p-4 sm:flex-row sm:items-center sm:justify-between bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <div className="flex-1 min-w-0">
              <p className="font-medium text-gray-900 break-words sm:truncate">
                {member.user.name || 'Unnamed'}
                {member.user.suspendedAt && <span className="ml-2 text-xs font-medium text-amber-700">suspended</span>}
              </p>
              <p className="text-sm text-gray-600 break-all sm:truncate" title={member.user.email}>{member.user.email}</p>
              <p className="text-xs text-gray-500">
                {member.customRole ? `Custom role: ${member.customRole.name} · ` : ''}
                {member.user.lastLoginAt ? `Last sign-in ${new Date(member.user.lastLoginAt).toLocaleString()}` : 'No sign-in recorded'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3 sm:shrink-0">
              {canManage ? (
                <select
                  aria-label={`Role of ${who(member)}`}
                  value={member.role}
                  onChange={(e) => {
                    const role = e.target.value as Role;
                    if (role !== member.role) setPending({ kind: 'role', member, role });
                  }}
                  disabled={busy}
                  className="min-h-11 sm:min-h-0 px-3 py-1.5 text-sm rounded-lg border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50"
                >
                  <option value="MEMBER">Member</option>
                  <option value="ADMIN">Admin</option>
                  <option value="OWNER">Owner</option>
                </select>
              ) : null}

              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${roleColors[member.role].bg} ${roleColors[member.role].text}`}>
                {member.role}
              </span>

              {canManage && (
                <button type="button"
                  onClick={() => setPending({ kind: 'remove', member })}
                  disabled={busy}
                  className="min-h-11 sm:min-h-0 px-2 sm:px-0 text-red-600 hover:text-red-700 text-sm font-medium disabled:opacity-50"
                >
                  Remove
                </button>
              )}
            </div>
          </motion.div>
        ))}

        {members.length === 0 && (
          <div className="text-center py-8 text-gray-500">This organization has no members</div>
        )}
      </div>

      <ConfirmationModal
        isOpen={pending !== null}
        title={pending?.kind === 'remove' ? 'Remove member?' : 'Change role?'}
        message={
          pending?.kind === 'remove'
            ? `${who(pending.member)} will lose access to this organization.`
            : pending
              ? `${who(pending.member)} will change from ${pending.member.role} to ${pending.role}.`
              : ''
        }
        confirmText={pending?.kind === 'remove' ? 'Remove' : 'Change role'}
        cancelText="Cancel"
        isDangerous={pending?.kind === 'remove'}
        isLoading={busy}
        showJustification={true}
        icon={pending?.kind === 'remove' ? 'warning' : 'info'}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </motion.div>
  );
}
