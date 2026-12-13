/**
 * @jest-environment node
 *
 * PW-306: reading the intake's invite list. The processing itself (site,
 * invites, notices, idempotency, the race) runs against PostgreSQL in the sim:
 * `sim/scenarios-intake.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const db = {
  getStartedIntake: { updateMany: jest.fn(), findUnique: jest.fn() },
  website: { findFirst: jest.fn() },
  notification: { findFirst: jest.fn(async () => null) },
  user: { findMany: jest.fn(async () => []) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/site-templates', () => ({ listSiteTemplates: jest.fn(async () => []), loadSiteTemplate: jest.fn(), orgParty: jest.fn(async () => null) }));
jest.mock('@campaignsites/provisioning-core', () => ({ resolveSiteDesignLock: jest.fn(async () => null) }));
jest.mock('@/lib/site-lifecycle', () => ({ isSlugHeld: jest.fn(async () => false), releaseExpiredHold: jest.fn() }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn() }));
jest.mock('@/lib/org-invites', () => ({ createOrgInvite: jest.fn() }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@/lib/billing/gates', () => ({ countSites: jest.fn(() => jest.fn()), withinLimit: jest.fn() }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
const mockEntitlements = jest.fn();
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
jest.mock('workflow/api', () => ({ start: jest.fn() }));

import { processIntake, sortInvites } from '@/lib/intake-processing';
import { withinLimit } from '@/lib/billing/gates';
import { notifyOrgAdmins } from '@/lib/org-notices';

describe('sortInvites', () => {
  it('splits on commas, semicolons and spaces, lowercases and dedupes', () => {
    expect(sortInvites(['A@x.org, b@y.org; c@z.org d@w.org', 'a@X.org'], null)).toEqual({ valid: ['a@x.org', 'b@y.org', 'c@z.org', 'd@w.org'], invalid: [] });
  });

  it('reports what is not an email instead of failing, and drops the owner', () => {
    expect(sortInvites(['jordan', 'me@campaign.org', 'x@', '@y.org', 'ok@ok.org'], 'Me@Campaign.org')).toEqual({ valid: ['ok@ok.org'], invalid: ['jordan', 'x@', '@y.org'] });
    expect(sortInvites([`${'a'.repeat(250)}@x.org`], null).invalid).toHaveLength(1);
    expect(sortInvites(['', '  '], null)).toEqual({ valid: [], invalid: [] });
  });
});

describe('BILL-7: an intake’s new site counts against the plan', () => {
  const intake = {
    id: 'in1', userId: 'u1', organizationId: 'o1', campaignName: 'Jordan for Council', officeSought: 'Council', electionDate: null, timeline: null,
    teamSize: null, budgetRange: null, donationPlatform: null, crmPlatform: null, emailPlatform: null, goals: [], teamInvites: [], notes: null,
    user: { email: 'j@x.org', name: 'J' },
  };

  it('creates the site under the sites limit; at the limit it tells the owners, keeps the brief and is not retried', async () => {
    db.getStartedIntake.updateMany.mockResolvedValue({ count: 1 });
    db.getStartedIntake.findUnique.mockResolvedValue(intake);
    db.website.findFirst.mockResolvedValue(null);
    (withinLimit as jest.Mock).mockResolvedValue({ ok: false, status: 402, reason: 'plan_limit', error: 'Your Starter plan allows 1 campaign website, and this would go past it.' });
    mockEntitlements.mockResolvedValue(require('../billing/helpers').starterEntitlements());

    expect(await processIntake('in1')).toEqual({ status: 'refused', reason: 'plan_limit', error: expect.stringContaining('allows 1 campaign website') });
    expect(withinLimit).toHaveBeenCalledWith('o1', expect.objectContaining({ limit: 'sites', adding: 1 }), expect.any(Function));
    expect(notifyOrgAdmins).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'o1', key: 'intake:in1', actionPath: '/tenant/o1/settings/billing', body: expect.stringContaining('Your brief is saved') }));
    expect(db.getStartedIntake.updateMany).toHaveBeenLastCalledWith({ where: { id: 'in1', status: 'processing' }, data: { status: 'processed' } });
    expect((notifyOrgAdmins as jest.Mock).mock.calls.at(-1)[0].body).toContain('an owner of your organization can choose a larger plan on your Billing page');
  });

  it('a plan our team arranged is made larger with our team, not on the Billing page', async () => {
    db.getStartedIntake.updateMany.mockResolvedValue({ count: 1 });
    db.getStartedIntake.findUnique.mockResolvedValue(intake);
    db.website.findFirst.mockResolvedValue(null);
    (withinLimit as jest.Mock).mockResolvedValue({ ok: false, status: 402, reason: 'plan_limit', error: 'Your Starter plan allows 1 campaign website, and this would go past it.' });
    const { starterEntitlements } = require('../billing/helpers');
    const say = async () => {
      (notifyOrgAdmins as jest.Mock).mockClear();
      await processIntake('in1');
      return (notifyOrgAdmins as jest.Mock).mock.calls.at(-1)[0].body as string;
    };
    mockEntitlements.mockResolvedValue({ ...starterEntitlements(), status: 'COMPED', compedUntil: null });
    expect(await say()).toContain('an owner of your organization can arrange a larger plan with our team');
    // An arrangement that has ended is the org's to replace.
    mockEntitlements.mockResolvedValue({ ...starterEntitlements(), status: 'COMPED', compedUntil: new Date(Date.now() - 86_400_000) });
    expect(await say()).toContain('choose a larger plan on your Billing page');
    // A payer's plan is the payer's to change.
    (withinLimit as jest.Mock).mockResolvedValue({ ok: false, status: 402, reason: 'plan_limit', billedThrough: true, error: 'x.' });
    expect(await say()).toContain('the organization that pays for yours would need a larger plan');
  });

  describe('the welcome says what billing needs before the first build', () => {
    const welcome = async () => {
      db.getStartedIntake.updateMany.mockResolvedValue({ count: 1 });
      db.getStartedIntake.findUnique.mockResolvedValue(intake);
      db.website.findFirst.mockResolvedValue({ id: 'w1' });
      (notifyOrgAdmins as jest.Mock).mockClear();
      expect(await processIntake('in1')).toMatchObject({ status: 'processed', websiteId: 'w1' });
      return (notifyOrgAdmins as jest.Mock).mock.calls.at(-1)[0].body as string;
    };
    const helpers = () => require('../billing/helpers');

    it('B14: on Free, that it is for drafts and a plan builds and publishes', async () => {
      mockEntitlements.mockResolvedValue(helpers().freeEntitlements());
      expect(await welcome()).toContain('You’re on the Free plan, for drafts: work on your site as much as you like. To build and publish it, choose a plan');
    });

    it('a paid plan not paid for, once payment is enforced, is told to choose a plan', async () => {
      mockEntitlements.mockResolvedValue(helpers().lapsedEntitlements(true, { plan: { key: 'starter', name: 'Starter', priceUsdMonthly: 99, selfServe: true } }));
      expect(await welcome()).toContain('Choose a plan on your Billing page (Settings → Billing) before your first build.');
    });

    it('a paid plan, or a plan that cannot be read, adds nothing', async () => {
      mockEntitlements.mockResolvedValue(helpers().starterEntitlements());
      expect(await welcome()).not.toMatch(/plan/i);
      mockEntitlements.mockRejectedValue(new Error('db down'));
      expect(await welcome()).not.toMatch(/plan/i);
    });
  });
});

describe('the form', () => {
  it('BILL-7: an existing account adds a campaign only as an owner or admin of its organization', () => {
    const route = readFileSync(join(__dirname, '..', '..', 'app/api/get-started/submit/route.ts'), 'utf8');
    expect(route).toMatch(/role !== 'OWNER' && role !== 'ADMIN'/);
    expect(route).toContain("message.includes('Only an owner or admin can add a campaign')");
  });

  it('starts processing after the intake is saved, outside the transaction', () => {
    const route = readFileSync(join(__dirname, '..', '..', 'app/api/get-started/submit/route.ts'), 'utf8');
    const tx = route.indexOf('await prisma.$transaction(');
    const started = route.indexOf('await startIntakeProcessing(intakeId)');
    expect(tx).toBeGreaterThan(0);
    expect(started).toBeGreaterThan(route.indexOf('return intake.id;', tx));
  });
});
