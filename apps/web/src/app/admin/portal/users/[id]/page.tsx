'use client';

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

interface PageProps {
  params: {
    id: string;
  };
}

export default function UserDetailPage({ params }: PageProps) {
  const userId = params.id;
  const { data: user, loading, error, refetch } = useUser(userId);

  if (loading) {
    return (
      <AdminLayout title="Loading user..." subtitle="Fetching user details">
        <SectionLoading />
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

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-6">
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
        </div>
      </div>
    </AdminLayout>
  );
}
