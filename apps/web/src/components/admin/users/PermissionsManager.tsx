'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState } from 'react';
import { ChangeRoleModal } from './ChangeRoleModal';
import { SectionLoading } from '@/components/ui/Skeleton';

interface Organization {
  id: string;
  name: string;
  memberRole: 'OWNER' | 'ADMIN' | 'MEMBER';
}

interface PermissionsManagerProps {
  /** The account type (User.role). */
  systemRole: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
  /** The user's SystemAdmin record and RBAC roles; null when they have none. */
  systemAdmin: { id: string; isActive: boolean; roles: Array<{ id: string; name: string }> } | null;
  organizations: Organization[];
  userId: string;
  userName?: string;
  onRoleChangeSuccess?: () => void;
}

interface UserPermissions {
  rolePermissions: Array<{ id: string; claim: string }>;
  overrides: Array<{ id: string; action: 'ALLOW' | 'DENY'; expiresAt: string | null; permission: { claim: string } }>;
}

export function PermissionsManager({
  systemRole,
  systemAdmin,
  organizations,
  userId,
  userName = 'User',
  onRoleChangeSuccess,
}: PermissionsManagerProps) {
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [showChangeRoleModal, setShowChangeRoleModal] = useState(false);
  const [userPermissions, setUserPermissions] = useState<UserPermissions | null>(null);
  const [permissionsError, setPermissionsError] = useState<string | null>(null);
  const [loadingPermissions, setLoadingPermissions] = useState(false);

  const roleNames = systemAdmin?.roles.map((r) => r.name) ?? [];
  // The role route refuses plain user accounts; do not offer what will fail.
  const canHoldAdminRole = systemRole !== 'USER';

  // The permissions API is keyed by SystemAdmin.id, not User.id.
  const fetchUserPermissions = async () => {
    if (!systemAdmin) return;
    setLoadingPermissions(true);
    setPermissionsError(null);
    try {
      const res = await fetch(`/api/admin/system-admins/${systemAdmin.id}/permissions`, {
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
      setUserPermissions(data);
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : 'Failed to load permissions');
    } finally {
      setLoadingPermissions(false);
    }
  };

  const handleViewPermissions = () => {
    if (!systemAdmin) return;
    if (!userPermissions) {
      fetchUserPermissions();
    }
    setShowPermissionsModal(true);
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.2 }}
        className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
      >
        <h3 className="text-lg font-bold text-gray-900 mb-6">Permissions & Roles</h3>

        {/* Account type and system-admin role */}
        <div className="mb-6 p-4 bg-blue-50 rounded-lg border border-blue-200">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-700">Account type</p>
              <p className="text-lg font-bold text-gray-900 mt-1">{systemRole}</p>
              <p className="text-sm font-medium text-gray-700 mt-4">Admin role</p>
              <p className="text-base font-semibold text-gray-900 mt-1">
                {roleNames.length ? roleNames.join(', ') : 'None'}
              </p>
              {systemAdmin && !systemAdmin.isActive && (
                <p className="text-xs text-yellow-700 mt-1">This system admin record is inactive.</p>
              )}
            </div>
            {canHoldAdminRole && (
              <button type="button"
                onClick={() => setShowChangeRoleModal(true)}
                className="min-h-11 self-start sm:min-h-0 px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
              >
                Change Role
              </button>
            )}
          </div>

          {systemAdmin ? (
            <button type="button"
              onClick={handleViewPermissions}
              className="mt-4 text-sm text-blue-700 hover:text-blue-900 underline"
            >
              View effective permission claims
            </button>
          ) : (
            <p className="mt-4 text-xs text-gray-600">
              No system-admin record: this account has no admin portal permissions.
            </p>
          )}
        </div>

        {/* Organization Roles */}
        {organizations.length > 0 && (
          <div>
            <p className="text-sm font-medium text-gray-700 mb-4">Organization Roles</p>
            <div className="space-y-3">
              {organizations.map((org, index) => (
                <motion.div
                  key={org.id}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.2, delay: 0.3 + index * 0.05 }}
                  className="p-3 sm:p-4 bg-gray-50 rounded-lg border border-gray-200 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 break-words">{org.name}</p>
                    <p className="text-sm text-gray-600">Role: {org.memberRole}</p>
                  </div>
                  <Link
                    href={`/admin/portal/organizations/${org.id}`}
                    className="inline-flex min-h-11 items-center self-start sm:min-h-0 sm:self-auto sm:shrink-0 px-3 py-2 text-sm text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-100 transition-colors"
                  >
                    Open organization
                  </Link>
                </motion.div>
              ))}
            </div>
          </div>
        )}
      </motion.div>

      {/* User Permissions Modal */}
      {showPermissionsModal && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setShowPermissionsModal(false)}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-lg shadow-overlay max-w-3xl w-full max-h-[90vh] flex flex-col"
          >
            {/* Header */}
            <div className="flex-shrink-0 border-b border-gray-200 p-4 sm:p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">User Permissions</h2>
                  <p className="text-sm text-gray-600 mt-1">
                    Admin role: {roleNames.length ? roleNames.join(', ') : 'None'}
                  </p>
                </div>
                <button type="button"
                  onClick={() => setShowPermissionsModal(false)}
                  className="flex-shrink-0 text-gray-400 hover:text-gray-600 transition-colors"
                  aria-label="Close modal"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
              {loadingPermissions ? (
                <SectionLoading />
              ) : userPermissions ? (
                <>
                  {/* Role Permissions */}
                  {userPermissions.rolePermissions.length > 0 && (
                    <div>
                      <h3 className="text-lg font-semibold text-gray-900 mb-4">
                        Role Permissions ({userPermissions.rolePermissions.length})
                      </h3>
                      <div className="grid gap-2">
                        {userPermissions.rolePermissions.map((perm) => (
                          <div key={perm.id} className="flex items-start gap-3 p-3 bg-green-50 rounded-lg border border-green-200">
                            <span className="text-green-600 mt-1">✓</span>
                            <div className="flex-1">
                              <div className="font-medium text-gray-900 break-all">{perm.claim}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Permission Overrides */}
                  {userPermissions.overrides.length > 0 && (
                    <div>
                      <h3 className="text-lg font-semibold text-gray-900 mb-4">
                        Permission Overrides ({userPermissions.overrides.length})
                      </h3>
                      <div className="grid gap-2">
                        {userPermissions.overrides.map((override) => (
                          <div
                            key={override.id}
                            className={`flex items-start gap-3 p-3 rounded-lg border ${
                              override.action === 'ALLOW'
                                ? 'bg-blue-50 border-blue-200'
                                : 'bg-red-50 border-red-200'
                            }`}
                          >
                            <span className={override.action === 'ALLOW' ? 'text-blue-600' : 'text-red-600'}>
                              {override.action === 'ALLOW' ? '✓' : '✕'}
                            </span>
                            <div className="flex-1">
                              <div className="font-medium text-gray-900 break-all">{override.permission.claim}</div>
                              <div className="text-xs mt-1">
                                <span
                                  className={`px-2 py-0.5 rounded ${
                                    override.action === 'ALLOW'
                                      ? 'bg-blue-100 text-blue-700'
                                      : 'bg-red-100 text-red-700'
                                  }`}
                                >
                                  {override.action}
                                </span>
                                {override.expiresAt && (
                                  <span className="ml-2 text-gray-500">
                                    until {new Date(override.expiresAt).toLocaleString()}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {userPermissions.rolePermissions.length === 0 && userPermissions.overrides.length === 0 && (
                    <div className="text-center py-8 text-gray-500">
                      No permissions assigned to this user
                    </div>
                  )}
                </>
              ) : (
                <div className="text-center py-8 text-gray-500">
                  Failed to load permissions{permissionsError ? `: ${permissionsError}` : ''}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex-shrink-0 border-t border-gray-200 p-4 sm:p-6 bg-gray-50 rounded-b-lg">
              <button type="button"
                onClick={() => setShowPermissionsModal(false)}
                className="w-full px-4 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Close
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}

      {/* Change Role Modal */}
      <ChangeRoleModal
        isOpen={showChangeRoleModal}
        userId={userId}
        userName={userName}
        currentRoles={roleNames}
        onClose={() => setShowChangeRoleModal(false)}
        onSuccess={() => {
          setUserPermissions(null);
          onRoleChangeSuccess?.();
        }}
      />
    </>
  );
}
