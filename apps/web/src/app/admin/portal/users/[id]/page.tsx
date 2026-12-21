'use client';

import { GonePanel } from '@/components/admin/shared/GonePanel';
import { useState } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import {
  UserProfile,
  UserActivityTimeline,
  PermissionsManager,
  UserActionsPanel,
} from '@/components/admin/users';
import Link from 'next/link';
import { useUser } from '@/hooks/useUsers';
import { SectionLoading } from '@/components/ui/Skeleton';
import { MobileDevicesCard } from '@/components/admin/devices/MobileDevicesCard';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';

interface PageProps {
  params: {
    id: string;
  };
}

export default function UserDetailPage({ params }: PageProps) {
  const userId = params.id;
  // LIVE-17: deleted elsewhere while open.
  const [gone, setGone] = useState(false);
  const { data: user, loading, error, refetch } = useUser(userId, { onGone: () => setGone(true) });
  const { hasPermission } = useSystemAdminPermissions();
  // A Global Admin by role, as the server decides (lib/admin-user-lifecycle isGlobalAdmin): not the
  // account type every portal account has.
  const globalAdmin = !!user?.systemAdmin?.isActive && user.systemAdmin.roles.some((r) => r.name === 'Global_Admin');

  if (loading) {
    return (
      <AdminLayout title="Loading user..." subtitle="Fetching user details">
        <SectionLoading />
      </AdminLayout>
    );
  }

  if (gone) {
    return (
      <AdminLayout title="User deleted" subtitle="">
        <GonePanel what="user" backHref="/admin/portal/users" backLabel="Back to Users" />
      </AdminLayout>
    );
  }

  if (error || !user) {
    return (
      <AdminLayout title="User not found" subtitle="Unable to load user details">
        <Link
          href="/admin/portal/users"
          className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700 mb-6"
        >
          ← Back to Users
        </Link>
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-red-700">
          {error?.message || 'User not found'}
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title={user.name || user.email}
      subtitle="User details and management"
    >
      <Link
        href="/admin/portal/users"
        className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700 mb-6"
      >
        ← Back to Users
      </Link>

      <div className="grid lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-4 sm:space-y-6">
          <UserProfile user={user} onEmailChange={() => refetch()} />
          <UserActivityTimeline activities={user.activity} />
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <PermissionsManager
            userId={user.id}
            userName={user.name || user.email}
            systemRole={user.role}
            systemAdmin={user.systemAdmin}
            organizations={user.organizations}
            onRoleChangeSuccess={refetch}
          />

          <UserActionsPanel userId={user.id} userStatus={user.status} onRefresh={refetch} />

          <MobileDevicesCard
            mode="admin"
            userId={user.id}
            userName={user.name || user.email}
            canSignOut={!globalAdmin && hasPermission('system_admin_portal:security:manage_sessions')}
            signOutNote={
              globalAdmin
                ? 'Global Admins sign out their own phones, from their profile.'
                : undefined
            }
          />
        </div>
      </div>
    </AdminLayout>
  );
}
