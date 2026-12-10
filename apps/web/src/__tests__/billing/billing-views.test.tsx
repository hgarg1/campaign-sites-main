/**
 * @jest-environment node
 *
 * BILL-1: until billing is connected, the billing views say so. They used to
 * draw a "Pro $49" plan, a Visa card ending 4242 and invoices from 2024.
 */
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'org_1' }) }));
jest.mock('@/components/tenant/shared', () => ({
  TenantLayout: ({ children, title }: { children: ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

import BillingPage from '@/app/tenant/[id]/settings/billing/page';
import { NoSubscriptionNotice, PlanCatalog } from '@/components/tenant/billing/PlanCatalog';

describe('billing views before billing is connected (BILL-1)', () => {
  const page = renderToStaticMarkup(<BillingPage />);

  it('invents no plan, card, invoice or button that does nothing', () => {
    for (const fake of ['Pro Plan', '$49', '4242', 'INV-2024', 'Next billing', 'Cancel Subscription', 'Switch to']) {
      expect(page).not.toContain(fake);
    }
    expect(page).not.toContain('<button');
  });

  it('says nothing is charged here, without telling an invoiced customer it has no plan', () => {
    expect(page).toContain('Online billing isn’t connected yet'.replace('’', '&#x27;'));
    expect(page).toContain('Nothing is being charged here');
    expect(page).toContain('Any plan you arranged with our team is unchanged and invoiced directly');
    expect(page).not.toMatch(/no subscription/i);
    expect(page).not.toMatch(/no invoices/i);
    expect(page).toContain('Invoices for a plan arranged with our team are sent to you directly');
  });

  it('shows the three plans at their /pricing prices', () => {
    const plans = renderToStaticMarkup(<PlanCatalog />);
    expect(plans).toContain('$99');
    expect(plans).toContain('$299');
    expect(plans).toContain('Custom');
    expect(plans).toContain('Most popular');
  });

  it('links to sales, this org’s usage and the full comparison', () => {
    const notice = renderToStaticMarkup(<NoSubscriptionNotice orgId="org_1" />);
    expect(notice).toContain('href="/contact"');
    expect(notice).toContain('href="/tenant/org_1/usage"');
    expect(notice).toContain('href="/pricing"');
  });

  it('keeps every decorative emoji away from screen readers', () => {
    // Strip the hidden spans; no emoji may be left for a screen reader to announce.
    const announced = page.replace(/<span aria-hidden="true">[^<]*<\/span>/g, '');
    expect(announced).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(page).toMatch(/<span aria-hidden="true">💳<\/span>/);
  });
});
