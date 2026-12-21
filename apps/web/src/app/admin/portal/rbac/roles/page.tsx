'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { usePageError } from '@/lib/live/form';
import { AdminLayout, ProtectedAdminLayout } from '@/components/admin/shared';
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import { SectionLoading } from '@/components/ui/Skeleton';
import { useDialogs } from '@/components/ui/Dialogs';
import { topics } from '@/lib/live-topics';

interface Role {
  id: string;
  name: string;
  description?: string;
  isBuiltIn: boolean;
  _count?: { permissions: number; adminAssignments: number };
}

interface Permission {
  id: string;
  claim: string;
  description?: string;
  category: string;
  operationType: string;
}

// Expandable permission category component
function PermissionCategory({
  category,
  permissions,
  selectedPermissions,
  onTogglePermission,
}: {
  category: string;
  permissions: Permission[];
  selectedPermissions: string[];
  onTogglePermission: (permId: string, checked: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const categoryCount = permissions.filter(p => selectedPermissions.includes(p.id)).length;

  return (
    <div className="border border-gray-200 rounded-lg overflow-hidden">
      {/* Category Header */}
      <button type="button"
        onClick={() => setExpanded(!expanded)}
        className="w-full bg-gray-50 hover:bg-gray-100 px-4 py-3 flex items-center justify-between transition-colors"
      >
        <div className="flex items-center gap-3">
          <svg
            className={`w-5 h-5 text-gray-600 transition-transform ${expanded ? 'rotate-90' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <div className="text-left">
            <h3 className="font-semibold text-gray-900 capitalize">{category}</h3>
            <p className="text-xs text-gray-600">{permissions.length} permissions</p>
          </div>
        </div>
        {categoryCount > 0 && (
          <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-xs font-medium">
            {categoryCount} selected
          </span>
        )}
      </button>

      {/* Category Permissions */}
      {expanded && (
        <div className="bg-white border-t border-gray-200 divide-y">
          {permissions.map(perm => (
            <label
              key={perm.id}
              className="flex items-start gap-3 p-3 hover:bg-blue-50 cursor-pointer transition-colors"
            >
              <input
                type="checkbox"
                checked={selectedPermissions.includes(perm.id)}
                onChange={(e) => onTogglePermission(perm.id, e.target.checked)}
                className="mt-1 w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <div className="flex-1 min-w-0">
                <div className="font-medium text-gray-900 break-all text-sm">{perm.claim}</div>
                {perm.description && (
                  <div className="text-sm text-gray-600 mt-0.5">{perm.description}</div>
                )}
                <div className="text-xs text-gray-500 mt-1">{perm.operationType}</div>
              </div>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export default function RolesPage() {
  const dialogs = useDialogs();
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState(true);
  const { error, setLoadError, setActionError, clearLoadError } = usePageError();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [selectedRole, setSelectedRole] = useState<Role | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [formData, setFormData] = useState({ name: '', description: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [filterCategory, setFilterCategory] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Load roles
  useEffect(() => {
    const loadData = async () => {
      try {
        const [rolesRes, permsRes] = await Promise.all([
          fetch('/api/admin/roles'),
          fetch('/api/admin/rbac/permissions-list'),
        ]);

        if (!rolesRes.ok || !permsRes.ok) throw new Error('Failed to load data');

        const rolesData = await rolesRes.json();
        const permsData = await permsRes.json();

        setRoles(rolesData);
        setPermissions(permsData);
      } catch (error) {
        console.error('Failed to load roles/permissions:', error);
        setLoadError('Failed to load roles and permissions');
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, []);
  // LIVE-13: roles made or changed by another admin show here; not under an open role dialog.
  useLiveRefresh(
    async (signal) => {
      const [rolesData, permsData] = await Promise.all([
        fetch('/api/admin/roles', { cache: 'no-store', signal }).then((r) => liveJson<Role[]>(r)),
        fetch('/api/admin/rbac/permissions-list', { cache: 'no-store', signal }).then((r) => liveJson<Permission[]>(r)),
      ]);
      setRoles(rolesData);
      setPermissions(permsData);
      clearLoadError();
    },
    { enabled: !loading, editing: showCreateModal || showEditModal || showPermissionsModal, paused: isSubmitting, topics: [topics.admin.rbac] },
  );

  const openCreateModal = () => {
    setFormData({ name: '', description: '' });
    setShowCreateModal(true);
  };

  const openEditModal = (role: Role) => {
    setSelectedRole(role);
    setFormData({ name: role.name, description: role.description || '' });
    setShowEditModal(true);
  };

  const openPermissionsModal = async (role: Role) => {
    setSelectedRole(role);
    try {
      const res = await fetch(`/api/admin/roles/${role.id}/permissions`);
      if (res.ok) {
        const perms = await res.json();
        setSelectedPermissions(perms.map((p: Permission) => p.id));
      }
    } catch (error) {
      console.error('Failed to load role permissions:', error);
    }
    setShowPermissionsModal(true);
  };

  const handleCreateRole = async () => {
    if (!formData.name.trim()) {
      setActionError('Role name is required');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/admin/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to create role');
      }

      const newRole = await res.json();
      setRoles([...roles, newRole]);
      announceChange(topics.admin.rbac);
      setShowCreateModal(false);
      setFormData({ name: '', description: '' });
      setActionError(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Failed to create role');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateRole = async () => {
    if (!selectedRole || !formData.name.trim()) {
      setActionError('Role name is required');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/admin/roles/${selectedRole.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to update role');
      }

      const updatedRole = await res.json();
      setRoles(roles.map(r => r.id === selectedRole.id ? updatedRole : r));
      announceChange(topics.admin.rbac);
      setShowEditModal(false);
      setSelectedRole(null);
      setActionError(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Failed to update role');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdatePermissions = async () => {
    if (!selectedRole) return;

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/admin/roles/${selectedRole.id}/permissions`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissionIds: selectedPermissions }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to update permissions');
      }

      setShowPermissionsModal(false);
      setActionError(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Failed to update permissions');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteRole = async (role: Role) => {
    if (role.isBuiltIn) {
      setActionError('Cannot delete built-in roles');
      return;
    }

    if (!(await dialogs.confirm({ title: `Delete the “${role.name}” role?`, body: 'Anyone who has it loses its permissions at once. This cannot be undone.', emoji: '🎭', tone: 'danger', confirmLabel: 'Delete role' }))) return;

    try {
      const res = await fetch(`/api/admin/roles/${role.id}`, {
        method: 'DELETE',
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to delete role');
      }

      setRoles(roles.filter(r => r.id !== role.id));
      announceChange(topics.admin.rbac);
      setActionError(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Failed to delete role');
    }
  };

  const filteredPermissions = permissions.filter(p => {
    const matchesCategory = !filterCategory || p.category === filterCategory;
    const matchesSearch = !searchQuery || 
      p.claim.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.description?.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const categories = [...new Set(permissions.map(p => p.category))].sort();

  const content = (
    <>
      {error && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg"
        >
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 break-words text-red-700">{error}</p>
            <button type="button"
              onClick={() => setActionError(null)}
              className="text-red-600 hover:text-red-800 font-medium text-sm"
            >
              Dismiss
            </button>
          </div>
        </motion.div>
      )}

      <div className="mb-6 flex flex-wrap justify-between items-center gap-3">
        <div>
          <p className="text-gray-600">Total roles: {roles.length}</p>
        </div>
        <button type="button"
          onClick={openCreateModal}
          className="min-h-11 sm:min-h-0 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
        >
          ➕ Create New Role
        </button>
      </div>

      {/* Roles List */}
      <div className="grid gap-4">
        {roles.map(role => (
          <motion.div
            key={role.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white border border-gray-200 rounded-lg p-4 hover:shadow-floating transition-shadow"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-semibold text-gray-900 break-words">{role.name}</h3>
                  {role.isBuiltIn && (
                    <span className="px-2 py-1 text-xs bg-gray-200 text-gray-700 rounded">Built-in</span>
                  )}
                </div>
                <p className="text-gray-600 mt-1 break-words">{role.description || 'No description'}</p>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500">
                  <span>Permissions: {role._count?.permissions || 0}</span>
                  <span>Assigned to: {role._count?.adminAssignments || 0} admins</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 sm:shrink-0">
                <button type="button"
                  onClick={() => openPermissionsModal(role)}
                  className="min-h-11 sm:min-h-0 px-3 py-1 text-sm bg-purple-100 text-purple-700 rounded hover:bg-purple-200 transition-colors"
                >
                  Permissions
                </button>
                {!role.isBuiltIn && (
                  <>
                    <button type="button"
                      onClick={() => openEditModal(role)}
                      className="min-h-11 sm:min-h-0 px-3 py-1 text-sm bg-blue-100 text-blue-700 rounded hover:bg-blue-200 transition-colors"
                    >
                      Edit
                    </button>
                    <button type="button"
                      onClick={() => handleDeleteRole(role)}
                      className="min-h-11 sm:min-h-0 px-3 py-1 text-sm bg-red-100 text-red-700 rounded hover:bg-red-200 transition-colors"
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      {/* Create Role Modal */}
      <AnimatePresence>
        {showCreateModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
            onClick={() => setShowCreateModal(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-lg shadow-overlay max-w-md w-full p-4 sm:p-6"
            >
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Create New Role</h2>
              
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Role Name *</label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    placeholder="e.g., Content Manager"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Description</label>
                  <textarea
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    rows={3}
                    placeholder="What does this role do?"
                  />
                </div>
              </div>

              <div className="flex gap-3 mt-6">
                <button type="button"
                  onClick={() => setShowCreateModal(false)}
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button type="button"
                  onClick={handleCreateRole}
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Creating...' : 'Create Role'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Edit Role Modal */}
      <AnimatePresence>
        {showEditModal && selectedRole && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
            onClick={() => setShowEditModal(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-lg shadow-overlay max-w-md w-full p-4 sm:p-6"
            >
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Edit Role</h2>
              
              <div className="space-y-4">
                <div>
                  <label htmlFor="f4df7455" className="block text-sm font-medium text-gray-700 mb-2">Role Name *</label>
                  <input id="f4df7455"
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    disabled={selectedRole.isBuiltIn}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-gray-100"
                  />
                </div>

                <div>
                  <label htmlFor="f4df7466" className="block text-sm font-medium text-gray-700 mb-2">Description</label>
                  <textarea id="f4df7466"
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    disabled={selectedRole.isBuiltIn}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-gray-100"
                    rows={3}
                  />
                </div>
              </div>

              <div className="flex gap-3 mt-6">
                <button type="button"
                  onClick={() => setShowEditModal(false)}
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button type="button"
                  onClick={handleUpdateRole}
                  disabled={isSubmitting || selectedRole.isBuiltIn}
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Manage Permissions Modal */}
      <AnimatePresence>
        {showPermissionsModal && selectedRole && (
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
              {/* Fixed Header */}
              <div className="flex-shrink-0 border-b border-gray-200 p-4 sm:p-6">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-bold text-gray-900">
                      Manage Permissions: {selectedRole.name}
                    </h2>
                    <p className="text-sm text-gray-600 mt-1">{selectedPermissions.length} selected</p>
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

                {/* Search and Filter */}
                <div className="mt-4 space-y-3">
                  <input
                    type="text"
                    placeholder="Search permissions..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                  <select
                    value={filterCategory}
                    onChange={(e) => setFilterCategory(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  >
                    <option value="">All Categories</option>
                    {categories.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Scrollable Permissions List - Grouped by Category */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
                {Object.entries(
                  filteredPermissions.reduce((acc, perm) => {
                    if (!acc[perm.category]) acc[perm.category] = [];
                    acc[perm.category].push(perm);
                    return acc;
                  }, {} as Record<string, Permission[]>)
                ).length > 0 ? (
                  Object.entries(
                    filteredPermissions.reduce((acc, perm) => {
                      if (!acc[perm.category]) acc[perm.category] = [];
                      acc[perm.category].push(perm);
                      return acc;
                    }, {} as Record<string, Permission[]>)
                  ).map(([category, perms]) => (
                    <PermissionCategory
                      key={category}
                      category={category}
                      permissions={perms}
                      selectedPermissions={selectedPermissions}
                      onTogglePermission={(permId, checked) => {
                        if (checked) {
                          setSelectedPermissions([...selectedPermissions, permId]);
                        } else {
                          setSelectedPermissions(selectedPermissions.filter(id => id !== permId));
                        }
                      }}
                    />
                  ))
                ) : (
                  <p className="text-gray-500 text-center py-8">No permissions found</p>
                )}
              </div>

              {/* Fixed Footer */}
              <div className="flex-shrink-0 border-t border-gray-200 p-4 sm:p-6 bg-gray-50 rounded-b-lg flex gap-3">
                <button type="button"
                  onClick={() => setShowPermissionsModal(false)}
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button type="button"
                  onClick={handleUpdatePermissions}
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving...' : `Save (${selectedPermissions.length} selected)`}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );

  if (loading) {
    return (
      <AdminLayout title="System Admin Roles" subtitle="Create and manage roles with permissions">
        <SectionLoading />
      </AdminLayout>
    );
  }

  return (
    <ProtectedAdminLayout
      title="System Admin Roles"
      subtitle="Create and manage roles with permissions"
      requiredClaim="system_admin_portal:rbac:view_roles"
    >
      {content}
    </ProtectedAdminLayout>
  );
}
