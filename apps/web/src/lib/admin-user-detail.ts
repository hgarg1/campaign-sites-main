/**
 * One user, as the admin portal's user page shows them: account state, the
 * organizations they belong to, their system-admin role (if any), and an
 * activity feed built only from recorded facts — timestamps on the account,
 * their websites and invites, and audit-log entries about them.
 */

import { prisma } from '@/lib/database';
import { userStatus, type AdminUserStatus } from '@/lib/admin-users';

export type UserActivityType =
  | 'account_created'
  | 'login'
  | 'password_changed'
  | 'website_created'
  | 'website_published'
  | 'invite_sent'
  | 'invite_accepted'
  | 'admin_action';

export type UserActivity = {
  id: string;
  type: UserActivityType;
  title: string;
  description?: string;
  timestamp: string;
};

export type AdminUserDetail = {
  id: string;
  email: string;
  name: string | null;
  role: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
  status: AdminUserStatus;
  organizationCount: number;
  websiteCount: number;
  createdAt: string;
  lastLogin: string | null;
  passwordChangedAt: string | null;
  suspendedAt: string | null;
  suspendedBy: { id: string; name: string | null; email: string } | null;
  deletedAt: string | null;
  passkeyCount: number;
  organizations: Array<{ id: string; name: string; memberRole: 'OWNER' | 'ADMIN' | 'MEMBER' }>;
  /** Null when the user has no SystemAdmin record (no portal permissions). */
  systemAdmin: { id: string; isActive: boolean; roles: Array<{ id: string; name: string }> } | null;
  activity: UserActivity[];
};

const FEED_LIMIT = 50;

function humanize(action: string): string {
  const words = action.toLowerCase().split('_').filter(Boolean);
  return words.length ? words.join(' ').replace(/^./, (c) => c.toUpperCase()) : action;
}

export async function getAdminUserDetail(userId: string): Promise<AdminUserDetail | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      createdAt: true,
      lastLoginAt: true,
      passwordChangedAt: true,
      suspendedAt: true,
      suspendedBy: true,
      deletedAt: true,
      _count: { select: { organizations: true, websites: true, passkeyCredentials: { where: { revokedAt: null } } } },
      organizations: {
        select: { role: true, organization: { select: { id: true, name: true } } },
        orderBy: { organization: { name: 'asc' } },
      },
    },
  });
  if (!user) return null;

  const [systemAdmin, websites, invitesSent, invitesAccepted, auditRows, suspender] = await Promise.all([
    prisma.systemAdmin.findUnique({
      where: { userId: user.id },
      select: { id: true, isActive: true, roleAssignments: { select: { role: { select: { id: true, name: true } } } } },
    }),
    prisma.website.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, name: true, createdAt: true, publishedAt: true },
    }),
    prisma.organizationInvite.findMany({
      where: { invitedByUserId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, email: true, createdAt: true, organization: { select: { name: true } } },
    }),
    prisma.organizationInvite.findMany({
      where: { email: user.email, status: 'ACCEPTED' },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, createdAt: true, organization: { select: { name: true } } },
    }),
    prisma.systemAdminAuditLog.findMany({
      where: { resourceId: user.id },
      orderBy: { performedAt: 'desc' },
      take: 20,
      select: { id: true, action: true, status: true, justification: true, performedAt: true, performedBy: true },
    }),
    user.suspendedBy
      ? prisma.user.findUnique({ where: { id: user.suspendedBy }, select: { id: true, name: true, email: true } })
      : Promise.resolve(null),
  ]);

  // Names for the admins who appear in the audit rows.
  const actorIds = Array.from(new Set(auditRows.map((r) => r.performedBy)));
  const actors = actorIds.length
    ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })
    : [];
  const actorName = new Map(actors.map((a) => [a.id, a.name || a.email]));

  const activity: UserActivity[] = [
    { id: `created-${user.id}`, type: 'account_created', title: 'Account created', timestamp: user.createdAt.toISOString() },
  ];
  if (user.lastLoginAt) {
    activity.push({ id: `login-${user.id}`, type: 'login', title: 'Last sign-in', timestamp: user.lastLoginAt.toISOString() });
  }
  if (user.passwordChangedAt) {
    activity.push({
      id: `password-${user.id}`,
      type: 'password_changed',
      title: 'Password last changed',
      timestamp: user.passwordChangedAt.toISOString(),
    });
  }
  for (const w of websites) {
    activity.push({ id: `site-${w.id}`, type: 'website_created', title: 'Website created', description: w.name, timestamp: w.createdAt.toISOString() });
    if (w.publishedAt) {
      activity.push({
        id: `published-${w.id}`,
        type: 'website_published',
        title: 'Website published',
        description: w.name,
        timestamp: w.publishedAt.toISOString(),
      });
    }
  }
  for (const i of invitesSent) {
    activity.push({
      id: `invite-${i.id}`,
      type: 'invite_sent',
      title: 'Invited someone to an organization',
      description: `${i.email} → ${i.organization.name}`,
      timestamp: i.createdAt.toISOString(),
    });
  }
  for (const i of invitesAccepted) {
    activity.push({
      id: `joined-${i.id}`,
      type: 'invite_accepted',
      title: 'Invited to an organization (accepted)',
      description: i.organization.name,
      timestamp: i.createdAt.toISOString(),
    });
  }
  for (const r of auditRows) {
    const by = actorName.get(r.performedBy) ?? r.performedBy;
    activity.push({
      id: `audit-${r.id}`,
      type: 'admin_action',
      title: `${humanize(r.action)}${r.status === 'failure' ? ' (failed)' : ''}`,
      description: [`by ${by}`, r.justification].filter(Boolean).join(' — '),
      timestamp: r.performedAt.toISOString(),
    });
  }
  activity.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: userStatus(user),
    organizationCount: user._count.organizations,
    websiteCount: user._count.websites,
    createdAt: user.createdAt.toISOString(),
    lastLogin: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    passwordChangedAt: user.passwordChangedAt ? user.passwordChangedAt.toISOString() : null,
    suspendedAt: user.suspendedAt ? user.suspendedAt.toISOString() : null,
    suspendedBy: suspender,
    deletedAt: user.deletedAt ? user.deletedAt.toISOString() : null,
    passkeyCount: user._count.passkeyCredentials,
    organizations: user.organizations.map((m) => ({ id: m.organization.id, name: m.organization.name, memberRole: m.role })),
    systemAdmin: systemAdmin
      ? { id: systemAdmin.id, isActive: systemAdmin.isActive, roles: systemAdmin.roleAssignments.map((a) => a.role) }
      : null,
    activity: activity.slice(0, FEED_LIMIT),
  };
}
