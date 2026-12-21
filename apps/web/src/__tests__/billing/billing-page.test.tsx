/**
 * BILL-13: the tenant billing page, mounted: what each role can do, Free (B14) and its way to a
 * paid plan, the portal for a subscription, invoices, and the return from Stripe Checkout.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

jest.mock('next/link', () => {
  const React = jest.requireActual('react');
  const MockLink = ({ href, children, ...rest }: { href: string; children: unknown }) => React.createElement('a', { href, ...rest }, children);
  MockLink.displayName = 'MockLink';
  return MockLink;
});
jest.mock('next/navigation', () => ({ usePathname: () => '/tenant/o1/settings/billing' }));
const toastError = jest.fn();
jest.mock('@/components/ui/toast', () => ({ useToast: () => ({ error: toastError }) }));
const confirm = jest.fn();
jest.mock('@/components/ui/ConfirmDialog', () => ({ useConfirm: () => ({ confirm }) }));

import { BillingView, heldPlan } from '@/components/tenant/billing/BillingView';

type Row = Record<string, any>;
const GB = 1024 ** 3;
const LIMITS = { sites: 1, customDomains: 0, buildsPerMonth: 20, llmBudgetUsdPerMonth: 100, storageBytes: 2 * GB };
const NONE = { crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false };
const PLANS = [
  { key: 'free', name: 'Free', priceUsdMonthly: 0, selfServe: false, limits: { ...LIMITS, buildsPerMonth: 0, llmBudgetUsdPerMonth: 0 }, features: NONE },
  { key: 'starter', name: 'Starter', priceUsdMonthly: 99, selfServe: true, limits: LIMITS, features: NONE },
  { key: 'growth', name: 'Growth', priceUsdMonthly: 299, selfServe: true, limits: LIMITS, features: { ...NONE, crmSync: true, photoCutouts: true } },
  { key: 'enterprise', name: 'Enterprise', priceUsdMonthly: null, selfServe: false, limits: LIMITS, features: { crmSync: true, photoCutouts: true, whiteLabel: true, childOrgs: true } },
];
const usage = (over: Row = {}) => ({
  plan: { key: 'free', name: 'Free', priceUsdMonthly: 0 }, enforce: true, standing: 'good', ended: false, overdue: false, billedThrough: false,
  limits: LIMITS, used: { sites: 1, customDomains: 0, buildsPerMonth: 3, llmBudgetUsdPerMonth: 4, storageBytes: 0 }, pool: null,
  account: { status: 'NONE', compedUntil: null, graceEndsAt: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, pendingPlanKey: null },
  ...over,
});
const summary = (over: Row = {}) => ({
  role: 'OWNER', canChange: true, online: 'on', paying: false, usage: usage(), plans: PLANS,
  account: { arranged: false, subscribed: false, cancelled: false, hasCustomer: false }, invoices: null, invoicesFailed: false, ...over,
});
const subscribed = () =>
  summary({
    usage: usage({ plan: { key: 'starter', name: 'Starter', priceUsdMonthly: 99 }, account: { status: 'ACTIVE', compedUntil: null, graceEndsAt: null, currentPeriodEnd: '2027-01-11T00:00:00.000Z', cancelAtPeriodEnd: false, pendingPlanKey: null } }),
    paying: true,
    account: { arranged: false, subscribed: true, cancelled: false, hasCustomer: true },
    invoices: [{ id: 'in_1', number: 'A-0001', created: '2026-12-11T00:00:00.000Z', totalUsd: 99, status: 'paid', url: 'https://invoice.stripe.com/i/1' }],
  });

let root: Root;
let host: HTMLDivElement;
let data: Row;
const fetchMock = jest.fn();

function respond(url: string, init?: RequestInit) {
  const ok = (body: unknown) => Promise.resolve({ ok: true, json: async () => body });
  if (url === '/api/tenant/o1/billing' && !init) return data === null ? Promise.resolve({ ok: false, json: async () => ({}) }) : ok(data);
  if (url.endsWith('/billing/checkout')) return ok({ url: 'https://checkout.stripe.com/c/1', kind: 'checkout' });
  if (url.endsWith('/billing/portal')) return ok({ url: 'https://billing.stripe.com/p/1' });
  if (url.endsWith('/checkout/sync')) return ok({ synced: true });
  return Promise.resolve({ ok: false, json: async () => ({}) });
}

async function mount() {
  await act(async () => {
    root.render(<BillingView orgId="o1" />);
  });
  await act(async () => {});
}
const text = () => host.textContent ?? '';
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
// The tab's live-socket ticket (PUSH-4) is no billing action.
const posts = () => fetchMock.mock.calls.filter(([url, init]) => init?.method === 'POST' && url !== '/api/live/ticket').map(([url, init]) => [url, init.body ? JSON.parse(init.body) : undefined]);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {}); // jsdom: navigation is not implemented
  fetchMock.mockImplementation(respond);
  global.fetch = fetchMock as never;
  window.history.replaceState(null, '', '/tenant/o1/settings/billing');
  data = summary();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  (console.error as jest.Mock).mockRestore();
});

describe('an owner on Free (B14)', () => {
  it('can choose Starter or Growth; Enterprise is a conversation; Free is theirs, with nothing to buy', async () => {
    await mount();
    expect(button('Choose Starter')).toBeTruthy();
    expect(button('Choose Growth')).toBeTruthy();
    expect(button('Choose Enterprise')).toBeUndefined();
    expect(button('Choose Free')).toBeUndefined();
    expect(host.querySelectorAll('a[href="/contact"]')).toHaveLength(1);
    expect(host.querySelector('a[href="/contact"]')?.textContent).toContain('Talk to us');
    const free = [...host.querySelectorAll('li')].find((li) => li.querySelector('h3')?.textContent?.includes('Free'))!;
    expect(free.textContent).toContain('Your plan');
    expect(free.textContent).toContain('Drafts only. Choose a plan to build and publish.');
    expect(free.textContent).not.toContain('/month');
    expect(text()).toContain('exclude applicable tax');
    expect(text()).toContain('An upgrade is charged the difference straight away');
  });

  it('goes straight to checkout for the plan key alone: there is nothing to give up', async () => {
    await mount();
    await act(async () => button('Choose Growth')!.click());
    expect(confirm).not.toHaveBeenCalled();
    expect(posts()).toEqual([['/api/tenant/o1/billing/checkout', { plan: 'growth' }]]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('a refused checkout is reported, not swallowed', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url.endsWith('/billing/checkout') ? Promise.resolve({ ok: false, json: async () => ({ error: 'Our team arranged your plan; contact us to change it.' }) }) : respond(url, init),
    );
    await mount();
    await act(async () => button('Choose Starter')!.click());
    expect(toastError).toHaveBeenCalledWith('Checkout didn’t start', 'Our team arranged your plan; contact us to change it.');
    expect(button('Choose Starter')!.disabled).toBe(false);
  });
});

describe('an org its payer stopped paying for (B4, B14)', () => {
  const kept = (over: Row = {}, accountOver: Row = {}) =>
    summary({
      usage: usage({
        plan: { key: 'growth', name: 'Growth', priceUsdMonthly: 299 },
        standing: 'lapsed',
        ended: true,
        account: { status: 'CANCELED', compedUntil: null, graceEndsAt: '2026-12-24T12:00:00.000Z', currentPeriodEnd: null, cancelAtPeriodEnd: false, pendingPlanKey: null, ...accountOver },
        ...over,
      }),
      account: { arranged: false, subscribed: false, cancelled: accountOver.status ? accountOver.status === 'CANCELED' : true, hasCustomer: false },
    });

  it('the payer’s plan it kept is not "Your plan": it can buy it, in grace or after', async () => {
    for (const over of [{ standing: 'grace', ended: false }, {}]) {
      data = kept(over);
      await mount();
      expect(button('Choose Growth')).toBeTruthy();
      expect(button('Choose Starter')).toBeTruthy();
      expect(text()).not.toContain('Your plan');
    }
  });

  it('a paid plan never paid for (NONE) is not held either; Free is, and a paid or arranged plan is', () => {
    const at = (key: string, status: string, ended = false, cancelled = false) =>
      heldPlan({ usage: usage({ plan: { key }, ended, account: { status } }) as never, account: { cancelled } as never }, key);
    expect(at('growth', 'NONE')).toBe(false);
    expect(at('growth', 'NONE', true)).toBe(false);
    expect(at('growth', 'CANCELED', false, true)).toBe(false);
    expect(at('free', 'NONE')).toBe(true);
    expect(at('growth', 'ACTIVE')).toBe(true);
    expect(at('growth', 'COMPED')).toBe(true);
    expect(heldPlan({ usage: usage({ plan: { key: 'growth' } }) as never, account: null }, 'starter')).toBe(false);
  });
});

describe('an owner with a subscription', () => {
  beforeEach(() => {
    data = subscribed();
  });

  it('manages it in the portal, sees the renewal and the invoice, and switches rather than buys', async () => {
    await mount();
    expect(text()).toContain('Your plan');
    expect(text()).toContain('Renews on January 11, 2027.');
    expect(button('Choose Starter')).toBeUndefined();
    expect(button('Switch to Growth')).toBeTruthy();
    const link = host.querySelector('a[href="https://invoice.stripe.com/i/1"]')!;
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(text()).toContain('A-0001');
    await act(async () => button('Manage plan, card and invoices')!.click());
    expect(posts()).toEqual([['/api/tenant/o1/billing/portal', undefined]]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('a cancellation shows its end date', async () => {
    data.usage.account.cancelAtPeriodEnd = true;
    await mount();
    expect(text()).toContain('Cancelled: the plan ends on January 11, 2027.');
  });

  it('nothing says nothing is being charged', async () => {
    await mount();
    expect(text()).not.toMatch(/nothing is (being )?charged/i);
  });
});

describe('everyone else', () => {
  it('an admin sees the plan and invoices but no button that changes it', async () => {
    data = { ...subscribed(), role: 'ADMIN', canChange: false };
    await mount();
    expect(text()).toContain('Only an owner of your organization can choose or change the plan.');
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(text()).toContain('A-0001');
  });

  it('a member is told who manages billing, and is shown no invoices', async () => {
    data = summary({ role: 'MEMBER', canChange: false, account: null, usage: usage({ account: null }) });
    await mount();
    expect(text()).toContain('Billing is managed by your organization’s owners.');
    expect(text()).toContain('Invoices are shown to your organization’s owners and admins.');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('an org billed through a payer is sent to the payer', async () => {
    data = summary({ account: null, usage: usage({ billedThrough: true, account: null }) });
    await mount();
    expect(text()).toContain('The organization that pays for yours chooses the plan.');
    expect(text()).toContain('Invoices go to the organization that pays for yours.');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('a plan our team arranged is changed through our team', async () => {
    data = summary({ account: { arranged: true, subscribed: false, hasCustomer: false } });
    await mount();
    expect(text()).toContain('Your plan was arranged with our team.');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('BILL-18: the Enterprise price our team set can be started by an owner, even on an arranged plan', async () => {
    const offer = { amountUsd: 12000, interval: 'year' };
    data = summary({ account: { arranged: true, subscribed: false, cancelled: false, hasCustomer: false, enterpriseOffer: offer } });
    await mount();
    expect(text()).toContain('who set the Enterprise price below for you');
    expect(text()).toContain('$12,000/year');
    expect(text()).toContain('Your price, set with our team');
    // Only Enterprise: the self-serve plans still go through our team.
    expect([...host.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['🏢 Start Enterprise']);
    await act(async () => button('Start Enterprise')!.click());
    expect(posts()).toEqual([['/api/tenant/o1/billing/checkout', { plan: 'enterprise' }]]);
  });

  it('on an Enterprise plan our team arranged, the owner can start paying for it at the price set', async () => {
    data = summary({
      usage: usage({ plan: { key: 'enterprise', name: 'Enterprise', priceUsdMonthly: null }, account: { ...usage().account, status: 'COMPED' } }),
      account: { arranged: true, subscribed: false, cancelled: false, hasCustomer: false, enterpriseOffer: { amountUsd: 12000, interval: 'year' } },
    });
    await mount();
    expect(text()).toContain('Your plan');
    expect(text()).toContain('$12,000/year');
    await act(async () => button('Start paying for Enterprise')!.click());
    expect(posts()).toEqual([['/api/tenant/o1/billing/checkout', { plan: 'enterprise' }]]);
  });

  it('a subscription on Enterprise changes with our team: no switch to another plan here', async () => {
    data = summary({
      paying: true,
      usage: usage({ plan: { key: 'enterprise', name: 'Enterprise', priceUsdMonthly: null }, account: { status: 'ACTIVE', compedUntil: null, graceEndsAt: null, currentPeriodEnd: '2027-12-11T00:00:00.000Z', cancelAtPeriodEnd: false, pendingPlanKey: null } }),
      account: { arranged: false, subscribed: true, cancelled: false, hasCustomer: true, enterpriseOffer: null },
    });
    await mount();
    expect(text()).toContain('Your Enterprise plan changes with our team.');
    expect(button('Switch to Growth')).toBeUndefined();
    expect(button('Start Enterprise')).toBeUndefined();
  });

  it('an admin or a member sees the price but cannot start it', async () => {
    const offer = { amountUsd: 900, interval: 'month' };
    data = summary({ role: 'ADMIN', canChange: false, account: { arranged: false, subscribed: false, cancelled: false, hasCustomer: false, enterpriseOffer: offer } });
    await mount();
    expect(text()).toContain('$900/month');
    expect(button('Start Enterprise')).toBeUndefined();
  });

  it('before online billing is set up, nothing can be bought and the page says nothing is charged', async () => {
    data = summary({ online: 'off' });
    await mount();
    expect(text()).toContain('Online billing isn’t connected yet, so nothing is charged here.');
    expect(text()).toContain('Plans can’t be bought online yet.');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('a paying org is never told nothing is charged, even by a member, or when Stripe can’t be reached', async () => {
    data = summary({ role: 'MEMBER', canChange: false, account: null, paying: true, online: 'off', usage: usage({ account: null }) });
    await mount();
    expect(text()).not.toMatch(/nothing is charged/i);
    act(() => root.unmount());
    root = createRoot(host);
    data = { ...subscribed(), online: 'unknown' };
    await mount();
    expect(text()).not.toMatch(/nothing is charged|can’t be bought online/i);
    expect(text()).toContain('We couldn’t reach online billing just now.');
    expect(button('Manage plan, card and invoices')).toBeTruthy();
  });

  it('an ended plan is chosen afresh, and its past invoices stay reachable', async () => {
    data = summary({
      usage: usage({ plan: { key: 'growth', name: 'Growth', priceUsdMonthly: 299 }, ended: true, standing: 'lapsed' }),
      account: { arranged: false, subscribed: false, cancelled: true, hasCustomer: true },
    });
    await mount();
    expect(button('Choose Growth')).toBeTruthy();
    expect(button('Past invoices and card')).toBeTruthy();
  });

  it('a cancelled plan still in its grace is not "Your plan": it can be chosen again', async () => {
    data = summary({
      usage: usage({ plan: { key: 'growth', name: 'Growth', priceUsdMonthly: 299 }, standing: 'grace' }),
      account: { arranged: false, subscribed: false, cancelled: true, hasCustomer: true },
    });
    await mount();
    expect(button('Choose Growth')).toBeTruthy();
  });

  it('an unpaid subscription keeps its plan as theirs and is asked to pay before switching', async () => {
    data = subscribed();
    data.usage = { ...data.usage, standing: 'lapsed', ended: true, overdue: true };
    await mount();
    expect(text()).toContain('Your plan');
    expect(text()).toContain('Pay the open invoice under Manage plan, card and invoices first; then you can switch plans.');
    expect(button('Switch to')).toBeUndefined();
    expect(button('Manage plan, card and invoices')).toBeTruthy();
  });

  it('a subscription that is overdue does not claim it renews', async () => {
    data = subscribed();
    data.usage.standing = 'grace';
    data.usage.overdue = true;
    await mount();
    expect(text()).not.toContain('Renews on');
  });

  it('the plan sits under the page’s own heading', async () => {
    await mount();
    expect(host.querySelector('#billing-plan')?.tagName).toBe('H2');
    expect(host.querySelector('#usage-plan')?.tagName).toBe('H3');
  });

  it('a page that cannot load offers to try again', async () => {
    data = null as never;
    await mount();
    expect(text()).toContain('Billing couldn’t be loaded.');
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
    expect(button('Try again')).toBeTruthy();
  });
});

describe('the return from Stripe Checkout', () => {
  it('a cancelled checkout changes nothing, says so, and leaves the address bar clean', async () => {
    window.history.replaceState(null, '', '/tenant/o1/settings/billing?checkout=cancelled');
    await mount();
    expect(text()).toContain('Checkout was cancelled. No change was made and nothing was charged.');
    expect(window.location.search).toBe('');
    expect(posts()).toEqual([]);
  });

  it('back from a plan switch in the portal, the change is acknowledged and the plan read again', async () => {
    jest.useFakeTimers();
    try {
      window.history.replaceState(null, '', '/tenant/o1/settings/billing?checkout=switched');
      await mount();
      expect(text()).toContain('Your plan change is saved.');
      expect(window.location.search).toBe('');
      const loads = () => fetchMock.mock.calls.filter(([u, i]) => u === '/api/tenant/o1/billing' && !i).length;
      await act(async () => {
        jest.advanceTimersByTime(4000);
      });
      expect(loads()).toBe(2);
      // A webhook later than that still shows without a manual reload.
      await act(async () => {
        jest.advanceTimersByTime(16000);
      });
      expect(loads()).toBe(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a completed checkout is confirmed from the session, then the page reloads', async () => {
    window.history.replaceState(null, '', '/tenant/o1/settings/billing?checkout=done&session_id=cs_test_1');
    await mount();
    await act(async () => {});
    expect(posts()).toEqual([['/api/tenant/o1/billing/checkout/sync', { sessionId: 'cs_test_1' }]]);
    expect(text()).toContain('Payment received. Your new plan is active.');
    expect(window.location.search).toBe('');
    expect(fetchMock.mock.calls.filter(([u, i]) => u === '/api/tenant/o1/billing' && !i)).toHaveLength(2);
  });

  it('a payment still being confirmed, or a session that is not this org’s, says so', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url.endsWith('/checkout/sync') ? Promise.resolve({ ok: true, json: async () => ({ synced: false }) }) : respond(url, init),
    );
    window.history.replaceState(null, '', '/tenant/o1/settings/billing?checkout=done&session_id=cs_test_1');
    await mount();
    await act(async () => {});
    expect(text()).toContain('Your payment is still being confirmed.');

    act(() => root.unmount());
    root = createRoot(host);
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url.endsWith('/checkout/sync') ? Promise.resolve({ ok: false, status: 404, json: async () => ({ error: 'That payment wasn’t for this organization. Its current plan is shown below.' }) }) : respond(url, init),
    );
    window.history.replaceState(null, '', '/tenant/o1/settings/billing?checkout=done&session_id=cs_other');
    await mount();
    await act(async () => {});
    expect(text()).toContain('That payment wasn’t for this organization. Its current plan is shown below.');
  });
});

it.each([
  ['subscribed', () => subscribed()],
  ['unpaid', () => ({ ...subscribed(), usage: { ...subscribed().usage, standing: 'lapsed', ended: true, overdue: true } })],
  ['Free', () => summary()],
  ['a member', () => summary({ role: 'MEMBER', canChange: false, account: null, usage: usage({ account: null }) })],
  ['offline', () => summary({ online: 'off' })],
  ['unreachable', () => ({ ...subscribed(), online: 'unknown' })],
])('keeps every decorative emoji away from screen readers (%s)', async (_name, make) => {
  data = make();
  await mount();
  const clone = host.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  expect(clone.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
});
