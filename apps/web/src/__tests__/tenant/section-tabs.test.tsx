/**
 * The tenant portal's sections with tabs (Settings, a website, Team): every part is a tab that
 * opens in place, at the address it always had, with no card or "Back to …" page between.
 */
import fs from 'fs';
import path from 'path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

jest.mock('next/link', () => {
  const React = jest.requireActual('react');
  const MockLink = React.forwardRef(({ href, children, ...rest }: { href: string; children: unknown }, ref: unknown) =>
    React.createElement('a', { href, ref, ...rest }, children),
  );
  MockLink.displayName = 'MockLink';
  return MockLink;
});
let pathname = '/tenant/o1/settings';
const push = jest.fn();
jest.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push }),
  useParams: () => ({ id: 'o1' }),
}));
const confirm = jest.fn();
jest.mock('@/components/ui/Dialogs', () => ({ useDialogs: () => ({ confirm }) }));
// The portal shell is tested elsewhere (layout/shell-scroll); here only what the section adds.
jest.mock('@/components/tenant/shared/TenantLayout', () => {
  const React = jest.requireActual('react');
  const { LeaveGuardProvider } = jest.requireActual('@/components/tenant/shared/LeaveGuard');
  return {
    TenantLayout: ({ title, subtitle, children }: { title: string; subtitle?: string; children: unknown }) =>
      React.createElement(LeaveGuardProvider, null, React.createElement('h1', null, title), React.createElement('p', { 'data-subtitle': '' }, subtitle), children),
  };
});
jest.mock('@/components/tenant/billing/BillingView', () => ({
  BillingView: ({ orgId }: { orgId: string }) => {
    const React = jest.requireActual('react');
    return React.createElement('section', { 'data-billing-view': orgId }, 'billing');
  },
}));

import { SectionTabs, activeSectionTab } from '@/components/tenant/shared/SectionTabs';
import { LeaveGuardProvider, useLeaveGuard } from '@/components/tenant/shared/LeaveGuard';
import { settingsTabs, teamTabs, websiteTabs } from '@/components/tenant/shared/sections';
import SettingsLayout from '@/app/tenant/[id]/settings/layout';
import BillingPage from '@/app/tenant/[id]/settings/billing/page';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  push.mockReset();
  confirm.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (ui: React.ReactNode) => act(() => root.render(ui));
const link = (label: string) => Array.from(host.querySelectorAll('a')).find((a) => a.textContent?.includes(label))!;

describe('which tab is open', () => {
  const site = websiteTabs('o1', 'w1');

  it('opens a section’s first tab only on its own address', () => {
    expect(activeSectionTab(site, '/tenant/o1/websites/w1')?.label).toBe('Overview');
    expect(activeSectionTab(site, '/tenant/o1/websites/w1/')?.label).toBe('Overview');
    expect(activeSectionTab(site, '/tenant/o1/websites/w1/domains')?.label).toBe('Domains');
  });

  it('keeps a tab open on the addresses below it (a request under Additions)', () => {
    expect(activeSectionTab(site, '/tenant/o1/websites/w1/additions/a1')?.label).toBe('Additions');
    expect(activeSectionTab(teamTabs('o1'), '/tenant/o1/team/invite')?.label).toBe('Invites');
    expect(activeSectionTab(settingsTabs('o1'), '/tenant/o1/settings/billing')?.label).toBe('Billing');
  });

  it('keeps every address the pages had (notices, emails, the app and Stripe link to them)', () => {
    expect(settingsTabs('o1').map((t) => t.href)).toEqual(
      ['', '/branding', '/notifications', '/billing', '/restrictions'].map((p) => `/tenant/o1/settings${p}`),
    );
    expect(teamTabs('o1').map((t) => t.href)).toEqual(['', '/invite', '/activity', '/roles'].map((p) => `/tenant/o1/team${p}`));
    expect(site.map((t) => t.href.replace('/tenant/o1/websites/w1', ''))).toEqual([
      '', '/editor', '/pages', '/additions', '/launch', '/submissions', '/supporter-wall', '/activity', '/integrations', '/domains',
    ]);
  });
});

describe('the tab bar', () => {
  it('marks the open tab for screen readers and keeps its emoji from them', () => {
    pathname = '/tenant/o1/settings/branding';
    render(
      <LeaveGuardProvider>
        <SectionTabs tabs={settingsTabs('o1')} label="Settings sections" />
      </LeaveGuardProvider>,
    );
    expect(host.querySelector('nav')?.getAttribute('aria-label')).toBe('Settings sections');
    const current = host.querySelectorAll('a[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain('Branding');
    const announced = host.innerHTML.replace(/<span aria-hidden="true">[^<]*<\/span>/g, '');
    expect(announced).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

function DirtyForm({ dirty }: { dirty: boolean }) {
  useLeaveGuard(dirty);
  return null;
}

describe('unsaved edits are not lost by a click', () => {
  const setup = (dirty: boolean) => {
    pathname = '/tenant/o1/settings';
    render(
      <LeaveGuardProvider>
        <SectionTabs tabs={settingsTabs('o1')} label="Settings sections" />
        <DirtyForm dirty={dirty} />
      </LeaveGuardProvider>,
    );
  };
  const click = (a: HTMLAnchorElement) => {
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      a.dispatchEvent(e);
    });
    return e;
  };

  it('goes straight to the tab when nothing is unsaved', () => {
    setup(false);
    // Runs after React's own listener on the root: records what the guard did, then stops
    // jsdom following the link (it cannot navigate).
    let held: boolean | null = null;
    host.addEventListener('click', (ev) => {
      held = ev.defaultPrevented;
      ev.preventDefault();
    });
    click(link('Billing'));
    expect(held).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks first, and stays when the person chooses to', async () => {
    setup(true);
    confirm.mockResolvedValue(false);
    const e = click(link('Billing'));
    expect(e.defaultPrevented).toBe(true);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Leave without saving?', confirmLabel: 'Leave without saving', cancelLabel: 'Keep editing', tone: 'danger' }));
    await act(async () => {});
    expect(push).not.toHaveBeenCalled();
  });

  it('leaves for the tab once the person confirms', async () => {
    setup(true);
    confirm.mockResolvedValue(true);
    click(link('Billing'));
    await act(async () => {});
    expect(push).toHaveBeenCalledWith('/tenant/o1/settings/billing');
  });

  it('holds a reload or a closed tab with the browser’s own prompt', () => {
    setup(true);
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });

  it('lets the page go once the edits are saved or dropped', () => {
    setup(false);
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
});

describe('every in-app link is guarded, not only the tabs', () => {
  const setup = (links: ReactNode) => {
    pathname = '/tenant/o1/websites/w1/editor';
    render(
      <LeaveGuardProvider>
        {links}
        <DirtyForm dirty />
      </LeaveGuardProvider>,
    );
  };
  // Records whether the guard held the click, then stops jsdom following the link.
  const clickAndSee = (a: HTMLAnchorElement, init: MouseEventInit = {}) => {
    let held: boolean | null = null;
    const after = (ev: Event) => {
      held = ev.defaultPrevented;
      ev.preventDefault();
    };
    host.addEventListener('click', after);
    act(() => {
      a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
    });
    host.removeEventListener('click', after);
    return { held: held ?? true };
  };

  it('holds a plain link elsewhere on the page (a banner’s "Choose a plan") and goes only once confirmed', async () => {
    setup(<a href="/tenant/o1/settings/billing">Choose a plan</a>);
    confirm.mockResolvedValue(true);
    expect(clickAndSee(link('Choose a plan')).held).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(push).toHaveBeenCalledWith('/tenant/o1/settings/billing');
  });

  it.each([
    ['opens in a new tab', <a key="a" href="/tenant/o1/settings/billing" target="_blank" rel="noreferrer">Go</a>, {}],
    ['is a download', <a key="a" href="/api/export.csv" download>Go</a>, {}],
    ['goes to another site', <a key="a" href="https://stripe.com/pay">Go</a>, {}],
    ['is a mail link', <a key="a" href="mailto:help@example.com">Go</a>, {}],
    ['jumps within the page', <a key="a" href="#plans">Go</a>, {}],
    // Same origin by the parser, but `//evil.com` as a path: the router would leave the site.
    ['is a dot-slash path to another host', <a key="a" href="/.//evil.com">Go</a>, {}],
    ['is a dot-dot path to another host', <a key="a" href="/..//evil.com">Go</a>, {}],
    ['is this site with a double-slash path', <a key="a" href={`${window.location.origin}//evil.com`}>Go</a>, {}],
    ['is a backslash path to another host', <a key="a" href="/\evil.com">Go</a>, {}],
    // eslint-disable-next-line jsx-a11y/anchor-is-valid -- the bad link is the point of the case
    ['is a javascript: link', <a key="a" href="javascript:void(0)">Go</a>, {}],
    ['is a ctrl-click (a new tab)', <a key="a" href="/tenant/o1/settings/billing">Go</a>, { ctrlKey: true }],
  ])('leaves alone a link that %s', (_why, a, init) => {
    setup(a);
    expect(clickAndSee(link('Go'), init as MouseEventInit).held).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('Settings → Billing', () => {
  it('is the billing page itself, inside the Settings tabs, with nothing to click through', () => {
    pathname = '/tenant/o1/settings/billing';
    render(
      <SettingsLayout>
        <BillingPage />
      </SettingsLayout>,
    );
    expect(host.querySelector('h1')?.textContent).toBe('Settings');
    expect(host.querySelector('a[aria-current="page"]')?.textContent).toContain('Billing');
    expect(host.querySelector('[data-billing-view="o1"]')).not.toBeNull();
    expect(host.querySelector('[data-subtitle]')?.textContent).toBe('Your plan, usage, plans on offer and invoices');
    expect(host.textContent).not.toMatch(/Open billing|Full Billing Page/);
  });
});

describe('no page in between', () => {
  const APP = path.join(__dirname, '..', '..', 'app', 'tenant');
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.tsx') ? [path.join(dir, e.name)] : []));

  it('has no "Back to Settings", "Back to website" or "Back to Team" link anywhere in the tenant portal', () => {
    const found = files(APP).filter((f) => /Back to (Settings|[Ww]ebsite\b|Team)/.test(fs.readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });

  it('renders each tab inside its section, never in a shell of its own', () => {
    const sections = ['[id]/settings', '[id]/team', path.join('[id]', 'websites', '[websiteId]')].map((s) => path.join(APP, s));
    const own = sections
      .flatMap((d) => files(d))
      .filter((f) => f.endsWith('page.tsx') && fs.readFileSync(f, 'utf8').includes('TenantLayout'));
    expect(own).toEqual([]);
  });
});
