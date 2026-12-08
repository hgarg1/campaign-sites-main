/**
 * @jest-environment node
 *
 * MOB-17: contributions on the phone. Owners and admins only; totals and a
 * recent list; a donor is a first name and last initial, and no email,
 * address, refcode or sync detail leaves the server.
 */
import { NextRequest, NextResponse } from 'next/server';

const db = { contributionEvent: { groupBy: jest.fn(), count: jest.fn(), findMany: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/org-integrations', () => ({ orgAccess: jest.fn() }));

import { orgAccess } from '@/lib/org-integrations';
import { GET } from '@/app/api/tenant/[orgId]/mobile/contributions/route';

const access = orgAccess as jest.Mock;
const call = () => GET(new NextRequest('https://campaign-sites.com/api/x'), { params: { orgId: 'o1' } });

beforeEach(() => {
  jest.clearAllMocks();
  access.mockResolvedValue({ ok: true, userId: 'u1' });
  db.contributionEvent.groupBy.mockResolvedValue([
    { kind: 'donation', _sum: { amountCents: 12_500 }, _count: { _all: 3 } },
    { kind: 'refund', _sum: { amountCents: -2_500 }, _count: { _all: 1 } },
    { kind: 'chargeback', _sum: { amountCents: 1_000 }, _count: { _all: 1 } },
  ]);
  db.contributionEvent.count.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => (where.syncStatus ? 4 : 1));
  db.contributionEvent.findMany.mockResolvedValue([
    {
      id: 'c1', kind: 'donation', amountCents: 5_000, donorFirstName: ' Maria José ', donorLastName: 'garcía', recurring: true,
      occurredAt: new Date('2026-12-08T10:00:00Z'), receivedAt: new Date('2026-12-08T10:01:00Z'), provider: 'actblue', website: { name: 'Main site' },
    },
    { id: 'c2', kind: 'refund', amountCents: -2_500, donorFirstName: null, donorLastName: null, recurring: false, occurredAt: null, receivedAt: new Date('2026-12-07T09:00:00Z'), provider: 'winred', website: null },
  ]);
});

describe('MOB-17 contributions for the app', () => {
  it('is for owners and admins only', async () => {
    access.mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    expect((await call()).status).toBe(403);
    expect(access).toHaveBeenCalledWith('o1', ['OWNER', 'ADMIN']);
    expect(db.contributionEvent.findMany).not.toHaveBeenCalled();
  });

  it('totals donations and, separately, money sent back', async () => {
    const body = await (await call()).json();
    expect(body.totals.day).toEqual({ raisedCents: 12_500, count: 3, recurring: 1, refundedCents: 3_500, refunds: 2 });
    expect(body.totals.month.recurring).toBe(1);
    expect(body.notSynced).toBe(4);
    expect(db.contributionEvent.count).toHaveBeenCalledWith({ where: { organizationId: 'o1', syncStatus: { in: ['failed', 'dead'] } } });
  });

  it('names a donor by first name and last initial, and sends nothing else about them', async () => {
    const res = await call();
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.recent).toEqual([
      { id: 'c1', kind: 'donation', amountCents: 5_000, donor: 'Maria G.', recurring: true, at: '2026-12-08T10:00:00.000Z', via: 'Main site' },
      { id: 'c2', kind: 'refund', amountCents: 2_500, donor: null, recurring: false, at: '2026-12-07T09:00:00.000Z', via: 'WinRed' },
    ]);
    const select = db.contributionEvent.findMany.mock.calls[0][0].select;
    for (const field of ['donorEmail', 'refcode', 'payload', 'formName', 'externalId', 'syncError', 'crmContactId']) expect(select).not.toHaveProperty(field);
    expect(JSON.stringify(body)).not.toMatch(/@|garcía|refcode|syncStatus|syncError|actblue/i);
  });

  it('lists by when a contribution happened, not when it arrived', async () => {
    db.contributionEvent.findMany.mockResolvedValue([
      { id: 'late', kind: 'donation', amountCents: 100, donorFirstName: 'A', donorLastName: 'B', recurring: false, occurredAt: new Date('2026-11-01T00:00:00Z'), receivedAt: new Date('2026-12-08T00:00:00Z'), provider: 'actblue', website: null },
      { id: 'new', kind: 'donation', amountCents: 100, donorFirstName: 'C', donorLastName: 'D', recurring: false, occurredAt: new Date('2026-12-07T00:00:00Z'), receivedAt: new Date('2026-12-07T00:00:00Z'), provider: 'actblue', website: null },
    ]);
    const body = await (await call()).json();
    expect(body.recent.map((r: { id: string }) => r.id)).toEqual(['new', 'late']);
  });

  it('a failure is a plain 500', async () => {
    db.contributionEvent.groupBy.mockRejectedValue(new Error('db down'));
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Could not load contributions. Try again.' });
  });
});
