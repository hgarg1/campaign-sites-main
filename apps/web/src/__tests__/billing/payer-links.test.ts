/**
 * @jest-environment node
 *
 * B6: a party's pool cannot be handed back its month. When an org stops being paid
 * for because the hierarchy changed (an admin move, a governance vote, a co-parent
 * removed), what it spent this month stays in the payer's month, its stale link is
 * cleared, and it gets the unlink grace. Billing never stops a tenant removing a parent:
 * that is how it ends the parent's access.
 */
type Row = Record<string, any>;
const NOW = new Date('2026-12-10T12:00:00Z');

const state = {
  accounts: new Map<string, Row>(),
  ancestors: new Set<string>(),
  descendants: [] as string[],
};

const db: Record<string, any> = {
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  $executeRaw: jest.fn(async () => 1),
  billingAccount: {
    findMany: jest.fn(async ({ where }: Row) =>
      [...state.accounts.values()].filter((a) => where.organizationId.in.includes(a.organizationId) && a.billedByOrgId),
    ),
    findUnique: jest.fn(async ({ where }: Row) => state.accounts.get(where.organizationId) ?? null),
    findFirst: jest.fn(async ({ where }: Row) =>
      [...state.accounts.values()].find((a) => where.organizationId.in.includes(a.organizationId) && where.billedByOrgId.in.includes(a.billedByOrgId)) ?? null,
    ),
    update: jest.fn(async ({ where, data }: Row) => Object.assign(state.accounts.get(where.organizationId)!, data)),
  },
  organization: {
    findUnique: jest.fn(async ({ where }: Row) => ({ deletedAt: null, parentId: null, billingAccount: state.accounts.get(where.id) ?? null })),
    update: jest.fn(),
  },
  organizationOwnership: { findFirst: jest.fn(), update: jest.fn(async () => ({ id: 'own1' })), findMany: jest.fn(async () => []) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/ancestry', () => ({
  isAncestor: jest.fn(async (a: string, d: string) => state.ancestors.has(`${a}>${d}`)),
  getDescendantIds: jest.fn(async () => state.descendants),
  getAncestorIds: jest.fn(async (id: string) => [...state.ancestors].filter((p) => p.endsWith(`>${id}`)).map((p) => p.split('>')[0])),
  insertAncestry: jest.fn(),
  removeAncestry: jest.fn(),
}));
const carryMemberMonth = jest.fn(async (_tx: unknown, _member: string, _payer: string) => ({ runs: 4, spentUsd: 120 }));
jest.mock('@/lib/billing/budget', () => ({ carryMemberMonth: (...a: [unknown, string, string]) => carryMemberMonth(...a) }));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: jest.fn(async () => 'u1'),
  verifyOrgOwner: jest.fn(async () => ({ role: 'OWNER' })),
  verifyOrgAdmin: jest.fn(),
}));
jest.mock('@/lib/governance', () => ({ getSystemConfigValue: jest.fn() }));
const emitDomainEvent = jest.fn();
jest.mock('@/lib/domain-events', () => ({ emitDomainEvent: (...a: unknown[]) => emitDomainEvent(...a) }));

import { NextRequest } from 'next/server';
import { settleEndedLinks } from '@/lib/billing/links';
import { DELETE as removeOwner } from '@/app/api/tenant/[orgId]/owners/route';

const account = (organizationId: string, extra: Row = {}) => ({
  organizationId,
  planKey: 'starter',
  status: 'NONE',
  compedUntil: null,
  graceEndsAt: null,
  billedByOrgId: null,
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  state.accounts = new Map([
    ['party', account('party', { status: 'ACTIVE' })],
    ['county', account('county', { billedByOrgId: 'party' })],
    ['city', account('city', { billedByOrgId: 'party' })],
  ]);
  state.ancestors = new Set(['party>county', 'party>city', 'county>city']);
  state.descendants = ['city'];
});

describe('after a hierarchy change', () => {
  it('an org no longer below its payer leaves the pool with its month carried, its link cleared, and 14 days', async () => {
    // county (and city with it) moved out from under the party
    state.ancestors.delete('party>county');
    state.ancestors.delete('party>city');
    expect(await settleEndedLinks('county', NOW)).toEqual({ ended: ['county', 'city'] });
    expect(carryMemberMonth).toHaveBeenCalledWith(db, 'county', 'party', NOW);
    expect(carryMemberMonth).toHaveBeenCalledWith(db, 'city', 'party', NOW);
    expect(state.accounts.get('county')).toMatchObject({ billedByOrgId: null, graceEndsAt: new Date('2026-12-24T12:00:00Z') });
    expect(db.$executeRaw).toHaveBeenCalled();
  });

  it('leaves alone a link that still holds, and is safe to run twice', async () => {
    state.ancestors.delete('party>city');
    expect(await settleEndedLinks('county', NOW)).toEqual({ ended: ['city'] });
    expect(state.accounts.get('county')!.billedByOrgId).toBe('party');
    expect(await settleEndedLinks('county', NOW)).toEqual({ ended: [] });
    expect(carryMemberMonth).toHaveBeenCalledTimes(1);
  });

  it('leaves a link the closure rebuild has put back by the time it holds the lock', async () => {
    state.ancestors.delete('party>city');
    // Another request finishes re-inserting the party above the city while this one waits for the lock.
    db.$executeRaw.mockImplementationOnce(async () => {
      state.ancestors.add('party>city');
      return 1;
    });
    expect(await settleEndedLinks('county', NOW)).toEqual({ ended: [] });
    expect(state.accounts.get('city')!.billedByOrgId).toBe('party');
    expect(carryMemberMonth).not.toHaveBeenCalled();
  });

  it('B14: an org on Free of its own keeps its paying payer’s plan as an ended one: 14 days of grace, then ended (B13)', async () => {
    state.accounts.set('party', account('party', { planKey: 'growth', status: 'ACTIVE' }));
    state.accounts.set('city', account('city', { billedByOrgId: 'party', planKey: 'free' }));
    state.ancestors.delete('party>city');
    expect(await settleEndedLinks('county', NOW)).toEqual({ ended: ['city'] });
    const city = state.accounts.get('city')!;
    expect(city).toMatchObject({ billedByOrgId: null, planKey: 'growth', status: 'CANCELED', graceEndsAt: new Date('2026-12-24T12:00:00Z') });
    const { planEnded, standingOf } = jest.requireActual('@/lib/billing/entitlements');
    expect(standingOf(city, NOW)).toBe('grace');
    expect(planEnded({ stripeSubscriptionId: null, ...city }, new Date('2026-12-25T00:00:00Z'))).toBe(true);
  });

  it('B4: never more than the payer had: a payer in grace passes on only what is left of it; a lapsed one, none', async () => {
    const payerGrace = new Date('2026-12-15T12:00:00Z');
    state.accounts.set('party', account('party', { planKey: 'growth', status: 'PAST_DUE', graceEndsAt: payerGrace }));
    state.accounts.set('city', account('city', { billedByOrgId: 'party', planKey: 'free' }));
    state.ancestors.delete('party>city');
    await settleEndedLinks('county', NOW);
    expect(state.accounts.get('city')).toMatchObject({ planKey: 'growth', status: 'CANCELED', graceEndsAt: payerGrace });

    state.accounts.set('party', account('party', { planKey: 'enterprise', status: 'CANCELED', graceEndsAt: null }));
    state.accounts.set('city', account('city', { billedByOrgId: 'party', planKey: 'free' }));
    await settleEndedLinks('county', NOW);
    const city = state.accounts.get('city')!;
    expect(city).toMatchObject({ planKey: 'enterprise', status: 'CANCELED', graceEndsAt: NOW }); // now, not null: in the notice window, so its `ended` notice is sent
    // Ended at once: no paid features, but its live site still publishes (B13), and a plan to buy.
    const { planEnded } = jest.requireActual('@/lib/billing/entitlements');
    expect(planEnded({ stripeSubscriptionId: null, ...city }, NOW)).toBe(true);
  });

  it('B14: a payer that was itself on Free leaves the org on Free: there was no plan to keep', async () => {
    state.accounts.set('party', account('party', { planKey: 'free' }));
    state.accounts.set('city', account('city', { billedByOrgId: 'party', planKey: 'free' }));
    state.ancestors.delete('party>city');
    await settleEndedLinks('county', NOW);
    expect(state.accounts.get('city')).toMatchObject({ billedByOrgId: null, planKey: 'free', graceEndsAt: null });
  });

  it('gives no grace to an org whose own plan is still good', async () => {
    state.accounts.set('city', account('city', { billedByOrgId: 'party', status: 'ACTIVE' }));
    state.ancestors.delete('party>city');
    await settleEndedLinks('county', NOW);
    expect(state.accounts.get('city')).toMatchObject({ billedByOrgId: null, graceEndsAt: null });
  });
});

describe('removing a co-parent', () => {
  const remove = (parentOrgId: string) =>
    removeOwner(new NextRequest('https://web.test/api/tenant/county/owners', { method: 'DELETE', body: JSON.stringify({ parentOrgId }) }), {
      params: { orgId: 'county' },
    });

  it('is never refused for billing, even when that parent pays: the re-parent event settles the link', async () => {
    db.organizationOwnership.findFirst.mockResolvedValue({ parentOrgId: 'party', childOrgId: 'county' });
    const res = await remove('party');
    expect(res.status).toBe(200);
    expect(db.organizationOwnership.update).toHaveBeenCalled();
    expect(emitDomainEvent).toHaveBeenCalledWith('org.reparented', expect.objectContaining({ orgId: 'county' }));
  });
});
