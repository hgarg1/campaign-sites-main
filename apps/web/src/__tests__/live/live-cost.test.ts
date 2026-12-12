/**
 * @jest-environment node
 *
 * LIVE-20: refreshing stays cheap. The admin billing page's Stripe status asks
 * Stripe for its tax setting at most every five minutes per server.
 */
import { TAX_STATUS_TTL_MS, forgetTaxStatusForTests, stripeTaxStatus } from '@/lib/billing/stripe-tax-status';

const stripeWith = (retrieve: jest.Mock) => ({ tax: { settings: { retrieve } } }) as never;

beforeEach(() => forgetTaxStatusForTests());

describe('stripeTaxStatus', () => {
  it('asks Stripe once, then answers from memory for five minutes', async () => {
    const retrieve = jest.fn().mockResolvedValue({ status: 'active' });
    const stripe = stripeWith(retrieve);
    expect(await stripeTaxStatus(stripe, 'sk_test_abcdef123456', 0)).toBe('active');
    expect(await stripeTaxStatus(stripe, 'sk_test_abcdef123456', TAX_STATUS_TTL_MS - 1)).toBe('active');
    expect(retrieve).toHaveBeenCalledTimes(1);
    retrieve.mockResolvedValue({ status: 'pending' });
    expect(await stripeTaxStatus(stripe, 'sk_test_abcdef123456', TAX_STATUS_TTL_MS)).toBe('pending');
    expect(retrieve).toHaveBeenCalledTimes(2);
  });

  it('does not keep "not active": turning it on in Stripe shows on the next refresh', async () => {
    const retrieve = jest.fn().mockResolvedValueOnce({ status: 'pending' }).mockResolvedValue({ status: 'active' });
    const stripe = stripeWith(retrieve);
    expect(await stripeTaxStatus(stripe, 'sk_test_abcdef123456', 0)).toBe('pending');
    expect(await stripeTaxStatus(stripe, 'sk_test_abcdef123456', 1)).toBe('active');
  });

  it('does not keep a failure: the next refresh asks again', async () => {
    const retrieve = jest.fn().mockRejectedValueOnce(new Error('Stripe down')).mockResolvedValue({ status: 'active' });
    const stripe = stripeWith(retrieve);
    expect(await stripeTaxStatus(stripe, 'sk_test_abcdef123456', 0)).toBeNull();
    expect(await stripeTaxStatus(stripe, 'sk_test_abcdef123456', 1)).toBe('active');
    expect(retrieve).toHaveBeenCalledTimes(2);
  });

  it('asks again for another key', async () => {
    const retrieve = jest.fn().mockResolvedValue({ status: 'active' });
    const stripe = stripeWith(retrieve);
    await stripeTaxStatus(stripe, 'sk_test_aaaaaa111111', 0);
    await stripeTaxStatus(stripe, 'sk_live_bbbbbb222222', 1);
    expect(retrieve).toHaveBeenCalledTimes(2);
  });
});
