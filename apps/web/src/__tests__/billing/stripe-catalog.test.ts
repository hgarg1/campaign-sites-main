/**
 * @jest-environment node
 *
 * BILL-10: Stripe sells what billing_plans says, at the prices /pricing shows. A second run
 * changes nothing; a new price replaces the old one; Legacy and Enterprise are never sold.
 */
import { syncCatalog, sellablePlans } from '@/lib/billing/stripe-catalog';
import { toPlanInfo } from '@/lib/billing/entitlements';
import { OFFERS } from '@/lib/plans';
import { SEEDED_PLAN_ROWS } from './helpers';

jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

type Row = Record<string, any>;
const iter = (rows: Row[]) => ({
  async *[Symbol.asyncIterator]() {
    yield* rows;
  },
});

function fakeStripe() {
  const products: Row[] = [];
  const prices: Row[] = [];
  const portals: Row[] = [];
  const stripe = {
    products: {
      list: jest.fn(() => iter(products)),
      create: jest.fn(async (p: Row) => {
        const row = { id: `prod_${products.length + 1}`, active: true, ...p };
        products.push(row);
        return row;
      }),
      update: jest.fn(async (id: string, p: Row) => Object.assign(products.find((x) => x.id === id)!, p)),
    },
    prices: {
      list: jest.fn(async ({ lookup_keys }: Row) => ({ data: prices.filter((p) => p.lookup_key === lookup_keys[0]).slice(0, 1) })),
      create: jest.fn(async (p: Row) => {
        if (p.transfer_lookup_key) prices.forEach((x) => x.lookup_key === p.lookup_key && (x.lookup_key = null));
        const { transfer_lookup_key: _t, recurring, ...rest } = p;
        const row = { id: `price_${prices.length + 1}`, active: true, recurring: { ...recurring, interval_count: 1 }, ...rest };
        prices.unshift(row);
        return row;
      }),
      update: jest.fn(async (id: string, p: Row) => Object.assign(prices.find((x) => x.id === id)!, p)),
    },
    billingPortal: {
      configurations: {
        list: jest.fn(() => iter(portals)),
        create: jest.fn(async (p: Row) => {
          const row = { id: `bpc_${portals.length + 1}`, ...p };
          portals.push(row);
          return row;
        }),
        update: jest.fn(async (id: string, p: Row) => Object.assign(portals.find((x) => x.id === id)!, p)),
      },
    },
  };
  return { stripe: stripe as any, products, prices, portals };
}

const plans = () => SEEDED_PLAN_ROWS.map((r) => toPlanInfo({ ...r, createdAt: new Date(), updatedAt: new Date() } as never));

it('sells Starter and Growth at the prices /pricing shows, and never Legacy or Enterprise', () => {
  const sold = sellablePlans(plans());
  expect(sold.map((p) => p.key)).toEqual(['starter', 'growth']);
  expect(sold.map((p) => ({ name: p.name, price: String(p.priceUsdMonthly) }))).toEqual(OFFERS.map((o) => ({ name: o.name, price: o.price })));
});

it('makes a product, a monthly USD price and the portal, then changes nothing on a second run', async () => {
  const { stripe, prices, portals } = fakeStripe();
  const first = await syncCatalog(stripe, plans());
  expect(first.plans.map((p) => [p.planKey, p.created])).toEqual([['starter', ['product', 'price']], ['growth', ['product', 'price']]]);
  expect(prices.find((p) => p.lookup_key === 'campaignsites_plan_starter_monthly')).toMatchObject({
    unit_amount: 9900, currency: 'usd', recurring: { interval: 'month' }, tax_behavior: 'exclusive', metadata: { planKey: 'starter', app: 'campaignsites' },
  });
  expect(stripe.products.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'CampaignSites Starter', tax_code: 'txcd_10103001' }), expect.anything());
  expect(first.portal.created).toBe(true);
  expect(portals[0].features.subscription_update.products).toEqual(first.plans.map((p) => ({ product: p.productId, prices: [p.priceId] })));
  expect(portals[0].features.subscription_update.proration_behavior).toBe('always_invoice'); // B5: an upgrade is charged at once
  expect(portals[0].features.subscription_cancel).toMatchObject({ mode: 'at_period_end' });

  const again = await syncCatalog(stripe, plans());
  expect(again.plans.map((p) => p.created)).toEqual([[], []]);
  expect(again.portal).toEqual({ id: first.portal.id, created: false });
  expect(stripe.products.create).toHaveBeenCalledTimes(2);
  expect(stripe.prices.create).toHaveBeenCalledTimes(2);
});

it('replaces a price when the plan’s price changes, retiring the old one', async () => {
  const { stripe, prices } = fakeStripe();
  await syncCatalog(stripe, plans());
  const old = prices.find((p) => p.lookup_key === 'campaignsites_plan_starter_monthly')!;
  const raised = plans().map((p) => (p.key === 'starter' ? { ...p, priceUsdMonthly: 129 } : p));
  const r = await syncCatalog(stripe, raised);
  expect(r.plans[0].created).toEqual(['price']);
  expect(old).toMatchObject({ active: false, lookup_key: null });
  expect(prices.find((p) => p.lookup_key === 'campaignsites_plan_starter_monthly')).toMatchObject({ unit_amount: 12900, active: true });
});
