/**
 * @jest-environment node
 *
 * The admin and tenant shells pin their height and scroll `main`. `main` must be positioned:
 * otherwise an absolutely positioned descendant (every `sr-only` label) far down a long page
 * is laid out against the document, stretches it past the window, and the page scrolls as
 * well as main. Seen on /admin/portal/billing (1222px document in a 674px window).
 */
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('@/components/admin/shared/AdminNavigation', () => ({ AdminNavigation: () => null }));
jest.mock('@/components/admin/shared/TopBar', () => ({ TopBar: () => null }));
jest.mock('@/components/tenant/shared/TenantNavigation', () => ({ TenantNavigation: () => null }));
jest.mock('@/components/tenant/shared/TenantTopBar', () => ({ TenantTopBar: () => null }));
jest.mock('@/components/tenant/shared/TenantThemeProvider', () => ({ TenantThemeProvider: () => null }));
jest.mock('@/components/tenant/SetupModal', () => ({ SetupModal: () => null }));
jest.mock('@/components/tenant/billing/StandingBanner', () => ({ StandingBanner: () => null }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), usePathname: () => '/tenant/o1' }));

import { AdminLayout } from '@/components/admin/shared/AdminLayout';
import { TenantLayout } from '@/components/tenant/shared/TenantLayout';

const mainClasses = (html: string) => (html.match(/<main class="([^"]*)"/)?.[1] ?? '').split(/\s+/);

it.each([
  ['admin', () => renderToStaticMarkup(<AdminLayout title="T">x</AdminLayout>)],
  ['tenant', () => renderToStaticMarkup(<TenantLayout title="T" orgId="o1">x</TenantLayout>)],
])('the %s shell scrolls main only, with main as the containing block', (_name, render) => {
  const cls = mainClasses(render());
  expect(cls).toEqual(expect.arrayContaining(['relative', 'overflow-y-auto']));
});
