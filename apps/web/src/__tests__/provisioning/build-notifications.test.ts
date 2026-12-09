/**
 * @jest-environment node
 *
 * PW-210: WEBSITE_PUBLISHED and WEBSITE_BUILD_FAILED, in-app and by email,
 * once per run, to the org's owners and admins and whoever started the run.
 */
const db = {
  notification: { findFirst: jest.fn() },
  website: { findUnique: jest.fn() },
  organizationMember: { findMany: jest.fn() },
  emailTemplate: { upsert: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@/lib/email-service', () => ({ emailService: { send: jest.fn() } }));

import { notifyRunOutcome } from '@/lib/build-notifications';
import { createNotification } from '@/lib/notifications';
import { emailService } from '@/lib/email-service';
import { logger } from '@/lib/logger';

const send = emailService.send as jest.Mock;
const base = { websiteId: 'w1', organizationId: 'o1', runId: 'wrun_1', actorUserId: 'u_member' };
const member = (userId: string, email: string | null, disabled: string[] = []) => ({
  userId,
  user: { email, notificationSettings: disabled.length ? { disabledTypes: disabled } : null },
});

beforeEach(() => {
  jest.clearAllMocks();
  db.notification.findFirst.mockResolvedValue(null);
  db.website.findUnique.mockResolvedValue({ name: 'Jordan for Senate', slug: 'jordan', domains: [] });
  db.organizationMember.findMany.mockResolvedValue([
    member('u_owner', 'owner@example.test'),
    member('u_member', 'member@example.test'),
    member('u_quiet', 'quiet@example.test', ['WEBSITE_PUBLISHED']),
  ]);
  send.mockResolvedValue({ messageId: 'm', logId: 'l' });
  db.emailTemplate.upsert.mockResolvedValue({ id: 't1' });
});

describe('PW-210 build notifications', () => {
  it('announces a published site with its address, in-app and by email, to everyone who has not opted out', async () => {
    const r = await notifyRunOutcome({ ...base, outcome: { ok: true, releaseId: 'rel_1', live: true } });
    expect(r).toEqual({ sent: 2, type: 'WEBSITE_PUBLISHED' });

    expect(db.organizationMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'o1', OR: [{ role: { in: ['OWNER', 'ADMIN'] } }, { userId: 'u_member' }] },
      }),
    );
    expect(createNotification).toHaveBeenCalledWith({
      type: 'WEBSITE_PUBLISHED',
      title: 'Jordan for Senate is live',
      body: 'The new version of Jordan for Senate is live at https://jordan.campaign-sites.com.',
      data: { runId: 'wrun_1', websiteId: 'w1', releaseId: 'rel_1', siteUrl: 'https://jordan.campaign-sites.com' },
      recipientIds: ['u_owner', 'u_member'],
      orgId: 'o1',
      actorId: 'u_member',
    });
    expect(send.mock.calls.map(([o]) => o.recipient)).toEqual(['owner@example.test', 'member@example.test']);
    expect(send.mock.calls[0][0]).toMatchObject({
      templateKey: 'notification',
      variables: { title: 'Jordan for Senate is live', actionUrl: 'https://campaign-sites.com/tenant/o1/websites/w1' },
    });
    // No priority: the template's colouring needs an `eq` helper the email service does not register.
    expect(send.mock.calls[0][0].variables).not.toHaveProperty('priority');
  });

  it('installs the built-in notification template if it is missing, without overwriting an edited one', async () => {
    await notifyRunOutcome({ ...base, outcome: { ok: true, releaseId: 'rel_1', live: true } });
    expect(db.emailTemplate.upsert).toHaveBeenCalledTimes(1);
    expect(db.emailTemplate.upsert.mock.calls[0][0]).toMatchObject({
      where: { key: 'notification' },
      update: {},
      create: { key: 'notification', requiredVars: ['title', 'message', 'actionUrl'] },
    });
  });

  it('uses the primary custom domain when the site has one', async () => {
    db.website.findUnique.mockResolvedValue({ name: 'Jordan', slug: 'jordan', domains: [{ hostname: 'jordanforsenate.org' }] });
    await notifyRunOutcome({ ...base, outcome: { ok: true, releaseId: 'rel_1', live: true } });
    expect((createNotification as jest.Mock).mock.calls[0][0].body).toContain('https://jordanforsenate.org');
  });

  it('reports a failed build with the reason', async () => {
    const r = await notifyRunOutcome({ ...base, outcome: { ok: false, error: 'brief.pdf is password-protected.' } });
    expect(r.type).toBe('WEBSITE_BUILD_FAILED');
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'WEBSITE_BUILD_FAILED',
        title: 'The build of Jordan for Senate failed',
        body: 'The build of Jordan for Senate failed: brief.pdf is password-protected.',
        recipientIds: ['u_owner', 'u_member', 'u_quiet'],
      }),
    );
    expect(send.mock.calls[0][0].variables).toMatchObject({ actionText: 'See what went wrong' });
  });

  it('says nothing about a held release', async () => {
    expect(await notifyRunOutcome({ ...base, outcome: { ok: true, releaseId: 'rel_1', live: false, held: 'policy' } })).toEqual({
      sent: 0,
      type: null,
    });
    expect(createNotification).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends once per run: a retried step finds the earlier notice', async () => {
    db.notification.findFirst.mockResolvedValue({ id: 'n_1' });
    await notifyRunOutcome({ ...base, outcome: { ok: true, releaseId: 'rel_1', live: true } });
    expect(db.notification.findFirst).toHaveBeenCalledWith({
      where: { type: 'WEBSITE_PUBLISHED', orgId: 'o1', data: { path: ['runId'], equals: 'wrun_1' } },
      select: { id: true },
    });
    expect(createNotification).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('logs an email that cannot be sent and carries on', async () => {
    send.mockRejectedValueOnce(new Error('SMTP settings not configured'));
    const r = await notifyRunOutcome({ ...base, outcome: { ok: false, error: 'x' } });
    expect(r.sent).toBe(2);
    expect(logger.warn).toHaveBeenCalledWith('Could not email a build notification', 'provisioning', expect.objectContaining({ error: 'SMTP settings not configured' }));
  });
});

describe('the launch email (SEO-12)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    db.notification.findFirst.mockResolvedValue(null);
    db.organizationMember.findMany.mockResolvedValue([member('u_owner', 'owner@example.test')]);
    send.mockResolvedValue({ messageId: 'm', logId: 'l' });
    db.emailTemplate.upsert.mockResolvedValue({ id: 't1' });
  });

  it('points the first publish at the launch checklist', async () => {
    db.website.findUnique.mockResolvedValue({ name: 'Jordan for Senate', slug: 'jordan', domains: [], _count: { releases: 1 } });
    await notifyRunOutcome({ ...base, outcome: { ok: true, releaseId: 'rel_1', live: true } });
    expect(db.website.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ _count: { select: { releases: { where: { publishedAt: { not: null } } } } } }) }),
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: expect.objectContaining({
          message: expect.stringContaining('launch checklist'),
          actionUrl: 'https://campaign-sites.com/tenant/o1/websites/w1/launch',
          actionText: 'Open your launch checklist',
        }),
      }),
    );
  });

  it('keeps later publishes plain', async () => {
    db.website.findUnique.mockResolvedValue({ name: 'Jordan for Senate', slug: 'jordan', domains: [], _count: { releases: 4 } });
    await notifyRunOutcome({ ...base, outcome: { ok: true, releaseId: 'rel_4', live: true } });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ variables: expect.objectContaining({ actionText: 'View the site' }) }));
  });
});
