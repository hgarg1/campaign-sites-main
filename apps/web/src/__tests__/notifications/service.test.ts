/**
 * Unit tests for the notification service (apps/web/src/lib/notifications.ts)
 *
 * Prisma is mocked so no database is required.
 */

import { NotificationEventType } from '@prisma/client';

// ── Mock prisma ──────────────────────────────────────────────────────────────
const mockFindMany = jest.fn();
const mockCreateMany = jest.fn();
const mockCount = jest.fn();

jest.mock('@/lib/database', () => ({
  prisma: {
    user: { findMany: (...args: unknown[]) => mockFindMany(...args) },
    organizationMember: { findMany: (...args: unknown[]) => mockFindMany(...args) },
    notification: {
      createMany: (...args: unknown[]) => mockCreateMany(...args),
      count: (...args: unknown[]) => mockCount(...args),
    },
  },
}));

const mockPush = jest.fn();
jest.mock('@/lib/push', () => ({
  PUSH_TYPES: jest.requireActual('@/lib/push').PUSH_TYPES,
  pushToUsers: (...args: unknown[]) => mockPush(...args),
}));

import { createNotification, notifyAdmins, notifyOrgMembers } from '@/lib/notifications';

// ── Helpers ──────────────────────────────────────────────────────────────────
function makeUser(overrides: {
  id: string;
  role: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
  orgMember?: boolean;
  disabledTypes?: NotificationEventType[];
  inApp?: boolean;
  push?: boolean;
}) {
  return {
    id: overrides.id,
    role: overrides.role,
    organizations: overrides.orgMember ? [{ id: 'member-record' }] : [],
    notificationSettings:
      overrides.disabledTypes || overrides.inApp !== undefined || overrides.push !== undefined
        ? { disabledTypes: overrides.disabledTypes ?? [], inApp: overrides.inApp ?? true, push: overrides.push ?? true }
        : null,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateMany.mockResolvedValue({ count: 0 });
  mockPush.mockResolvedValue({ sent: 0, failed: 0, cleared: 0 });
});

// ── Channels: in-app and push (MOB-6) ───────────────────────────────────────

describe('createNotification channels', () => {
  const announce = (recipientIds: string[], type: NotificationEventType = NotificationEventType.WEBSITE_PUBLISHED) =>
    createNotification({
      type,
      title: 'Maintenance',
      body: 'Tonight at ten.',
      data: { link: '/admin/portal' },
      recipientIds,
    });

  it('records a notification already read for someone who turned in-app off, so it never counts as unread', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'quiet', role: 'ADMIN', inApp: false }),
      makeUser({ id: 'loud', role: 'ADMIN' }),
    ]);
    await announce(['quiet', 'loud']);
    const rows = mockCreateMany.mock.calls[0][0].data;
    expect(rows.find((r: { recipientId: string }) => r.recipientId === 'quiet').readAt).toBeInstanceOf(Date);
    expect(rows.find((r: { recipientId: string }) => r.recipientId === 'loud').readAt).toBeNull();
  });

  it('pushes to everyone who did not turn push off, with what the app needs to open it', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'a1', role: 'ADMIN' }),
      makeUser({ id: 'a2', role: 'ADMIN', push: false }),
      makeUser({ id: 'a3', role: 'ADMIN', inApp: false }),
    ]);
    await announce(['a1', 'a2', 'a3']);
    expect(mockPush).toHaveBeenCalledWith(['a1', 'a3'], {
      title: 'Maintenance',
      body: 'Tonight at ten.',
      data: { link: '/admin/portal', type: 'WEBSITE_PUBLISHED' },
    });
  });

  it('pushes only website and governance notifications; account and admin notices stay off lock screens', async () => {
    mockFindMany.mockResolvedValueOnce([makeUser({ id: 'a1', role: 'ADMIN' })]);
    await announce(['a1'], NotificationEventType.SYSTEM_ANNOUNCEMENT);
    expect(mockCreateMany).toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('pushes a campaign\'s own site additions, never platform staff\'s queue (ADD-16)', async () => {
    mockFindMany.mockResolvedValue([makeUser({ id: 'a1', role: 'ADMIN' })]);
    await announce(['a1'], NotificationEventType.ADDITION_APPROVAL_REQUESTED);
    expect(mockPush).toHaveBeenCalledTimes(1);
    for (const staff of [NotificationEventType.ADDITION_NEEDS_COMPONENT, NotificationEventType.ADDITION_ESCALATED, NotificationEventType.ADDITION_SIGNOFF_REQUESTED]) {
      await announce(['a1'], staff);
    }
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('a note someone wrote stays off the lock screen: the push carries pushBody', async () => {
    mockFindMany.mockResolvedValueOnce([makeUser({ id: 'a1', role: 'ADMIN' })]);
    await createNotification({ type: NotificationEventType.ADDITION_UPDATED, title: 'Declined: Rides', body: 'Their note: private words', pushBody: 'Open it to read why.', recipientIds: ['a1'] });
    expect(mockCreateMany.mock.calls[0][0].data[0].body).toBe('Their note: private words');
    expect(mockPush.mock.calls[0][1]).toMatchObject({ title: 'Declined: Rides', body: 'Open it to read why.' });
  });

  it('does not hold the notification up waiting on Expo', async () => {
    jest.useFakeTimers();
    try {
      mockFindMany.mockResolvedValueOnce([makeUser({ id: 'a1', role: 'ADMIN' })]);
      mockPush.mockReturnValueOnce(new Promise(() => undefined));
      const done = announce(['a1']);
      await jest.advanceTimersByTimeAsync(8000);
      await expect(done).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('pushes nothing for a type the user turned off', async () => {
    mockFindMany.mockResolvedValueOnce([makeUser({ id: 'a1', role: 'ADMIN', disabledTypes: [NotificationEventType.WEBSITE_PUBLISHED] })]);
    await announce(['a1']);
    expect(mockCreateMany).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('still records the notification when pushing fails', async () => {
    mockFindMany.mockResolvedValueOnce([makeUser({ id: 'a1', role: 'ADMIN' })]);
    mockPush.mockRejectedValueOnce(new Error('expo down'));
    await expect(announce(['a1'])).resolves.toBeUndefined();
    expect(mockCreateMany).toHaveBeenCalled();
  });
});

// ── createNotification ────────────────────────────────────────────────────────

describe('createNotification', () => {
  it('does nothing when recipientIds is empty', async () => {
    await createNotification({
      type: NotificationEventType.SYSTEM_ANNOUNCEMENT,
      title: 'Hi',
      body: 'Test',
      recipientIds: [],
    });
    expect(mockFindMany).not.toHaveBeenCalled();
    expect(mockCreateMany).not.toHaveBeenCalled();
  });

  it('delivers system type to ADMIN users', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'admin1', role: 'ADMIN' }),
    ]);
    await createNotification({
      type: NotificationEventType.POLICY_ASSIGNED,
      title: 'Policy',
      body: 'A policy was assigned.',
      recipientIds: ['admin1'],
    });
    expect(mockCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ recipientId: 'admin1' }),
        ]),
      })
    );
  });

  it('blocks system type for non-admin users', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'user1', role: 'USER' }),
    ]);
    await createNotification({
      type: NotificationEventType.SECURITY_ALERT,
      title: 'Alert',
      body: 'Something happened.',
      recipientIds: ['user1'],
    });
    expect(mockCreateMany).not.toHaveBeenCalled();
  });

  it('delivers system type to GLOBAL_ADMIN', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'ga1', role: 'GLOBAL_ADMIN' }),
    ]);
    await createNotification({
      type: NotificationEventType.USER_ROLE_CHANGED,
      title: 'Role changed',
      body: 'A role was updated.',
      recipientIds: ['ga1'],
    });
    expect(mockCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ recipientId: 'ga1' }),
        ]),
      })
    );
  });

  it('delivers org type to org members', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'member1', role: 'USER', orgMember: true }),
    ]);
    await createNotification({
      type: NotificationEventType.ORG_MEMBER_ADDED,
      title: 'Member added',
      body: 'Someone joined.',
      recipientIds: ['member1'],
      orgId: 'org-abc',
    });
    expect(mockCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ recipientId: 'member1', orgId: 'org-abc' }),
        ]),
      })
    );
  });

  it('blocks org type for non-members when orgId is specified', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'outsider1', role: 'USER', orgMember: false }),
    ]);
    await createNotification({
      type: NotificationEventType.ORG_MEMBER_REMOVED,
      title: 'Member removed',
      body: 'Someone left.',
      recipientIds: ['outsider1'],
      orgId: 'org-abc',
    });
    expect(mockCreateMany).not.toHaveBeenCalled();
  });

  it('skips recipients who disabled the notification type', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({
        id: 'admin1',
        role: 'ADMIN',
        disabledTypes: [NotificationEventType.POLICY_ASSIGNED],
      }),
    ]);
    await createNotification({
      type: NotificationEventType.POLICY_ASSIGNED,
      title: 'Policy',
      body: 'Assigned.',
      recipientIds: ['admin1'],
    });
    expect(mockCreateMany).not.toHaveBeenCalled();
  });

  it('delivers to users whose disabledTypes does NOT include the type', async () => {
    mockFindMany.mockResolvedValueOnce([
      makeUser({
        id: 'admin2',
        role: 'ADMIN',
        disabledTypes: [NotificationEventType.SYSTEM_ANNOUNCEMENT],
      }),
    ]);
    await createNotification({
      type: NotificationEventType.POLICY_ASSIGNED,
      title: 'Policy',
      body: 'Assigned.',
      recipientIds: ['admin2'],
    });
    expect(mockCreateMany).toHaveBeenCalled();
  });
});

// ── notifyAdmins ──────────────────────────────────────────────────────────────

describe('notifyAdmins', () => {
  it('fans out to all ADMIN + GLOBAL_ADMIN users', async () => {
    // First call: user.findMany to get admins
    mockFindMany.mockResolvedValueOnce([
      { id: 'admin1' },
      { id: 'ga1' },
    ]);
    // Second call inside createNotification: user.findMany for eligibility
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'admin1', role: 'ADMIN' }),
      makeUser({ id: 'ga1', role: 'GLOBAL_ADMIN' }),
    ]);

    await notifyAdmins({
      type: NotificationEventType.USER_CREATED,
      title: 'New user',
      body: 'A user was created.',
    });

    expect(mockCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ recipientId: 'admin1' }),
          expect.objectContaining({ recipientId: 'ga1' }),
        ]),
      })
    );
  });

  it('does nothing when there are no admins', async () => {
    mockFindMany.mockResolvedValueOnce([]);
    await notifyAdmins({
      type: NotificationEventType.SECURITY_ALERT,
      title: 'Alert',
      body: 'Something.',
    });
    expect(mockCreateMany).not.toHaveBeenCalled();
  });
});

// ── notifyOrgMembers ──────────────────────────────────────────────────────────

describe('notifyOrgMembers', () => {
  it('fans out to all members of an org', async () => {
    // First call: organizationMember.findMany
    mockFindMany.mockResolvedValueOnce([
      { userId: 'user1' },
      { userId: 'user2' },
    ]);
    // Second call inside createNotification
    mockFindMany.mockResolvedValueOnce([
      makeUser({ id: 'user1', role: 'USER', orgMember: true }),
      makeUser({ id: 'user2', role: 'USER', orgMember: true }),
    ]);

    await notifyOrgMembers('org-xyz', {
      type: NotificationEventType.ORG_MEMBER_ADDED,
      title: 'Member added',
      body: 'Someone joined.',
    });

    expect(mockCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ recipientId: 'user1', orgId: 'org-xyz' }),
          expect.objectContaining({ recipientId: 'user2', orgId: 'org-xyz' }),
        ]),
      })
    );
  });

  it('does nothing when no members are found', async () => {
    mockFindMany.mockResolvedValueOnce([]);
    await notifyOrgMembers('org-empty', {
      type: NotificationEventType.ORG_MEMBER_REMOVED,
      title: 'Removed',
      body: 'Someone left.',
    });
    expect(mockCreateMany).not.toHaveBeenCalled();
  });

  it('passes role filter to the query', async () => {
    mockFindMany.mockResolvedValueOnce([]);
    await notifyOrgMembers(
      'org-xyz',
      { type: NotificationEventType.ORG_ROLE_CHANGED, title: 'Role', body: 'Changed.' },
      ['OWNER', 'ADMIN']
    );
    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ role: { in: ['OWNER', 'ADMIN'] } }),
      })
    );
  });
});
