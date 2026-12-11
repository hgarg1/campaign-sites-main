/**
 * @jest-environment node
 *
 * The spend reads go through the client they are given: inside a transaction,
 * its tx. Production gives a function one database connection
 * (connection_limit=1), so a read through prisma inside a transaction waits for
 * the connection the transaction holds until it expires: that is what stopped
 * site-addition fits from starting (prepareFit) and would stop carryMemberMonth.
 */
const prismaMock = {
  buildJob: { count: jest.fn(() => { throw new Error('prisma used inside a transaction'); }), aggregate: jest.fn(() => { throw new Error('prisma used inside a transaction'); }) },
  billingUsageCarry: { aggregate: jest.fn(() => { throw new Error('prisma used inside a transaction'); }), upsert: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: prismaMock }));

import { carryMemberMonth, monthlySpendUsd, monthlyUsage } from '@/lib/billing/budget';

const tx = () => ({
  buildJob: { count: jest.fn(async () => 2), aggregate: jest.fn(async () => ({ _sum: { costUsd: 1.5 } })) },
  billingUsageCarry: { aggregate: jest.fn(async () => ({ _sum: { runs: 1, costUsd: 0.5 } })), upsert: jest.fn(async () => ({})) },
});

describe('spend reads inside a transaction', () => {
  it('monthlyUsage and monthlySpendUsd read only through the client given', async () => {
    const t = tx();
    expect(await monthlyUsage('o1', new Date(), 'own', t as never)).toEqual({ runs: 3, spentUsd: 2 });
    expect(await monthlySpendUsd('o1', new Date(), 'own', t as never)).toBe(2);
    expect(prismaMock.buildJob.aggregate).not.toHaveBeenCalled();
  });

  it('carryMemberMonth reads the member\u2019s month through its own tx', async () => {
    const t = tx();
    await expect(carryMemberMonth(t as never, 'o_member', 'o_payer')).resolves.toEqual({ runs: 3, spentUsd: 2 });
    expect(t.billingUsageCarry.upsert).toHaveBeenCalled();
    expect(prismaMock.buildJob.count).not.toHaveBeenCalled();
  });
});
