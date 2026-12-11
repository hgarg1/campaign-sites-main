/**
 * ADD-20: the tenant bell. "For you" shows this person's notices for this
 * organization; a link is followed only inside this organization's portal.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { tenantNoticePath, tenantNoticeTarget } from '@/lib/notice-links';

jest.mock('next/link', () => {
  const React = jest.requireActual('react');
  const MockLink = ({ href, children, ...rest }: { href: string; children: unknown }) => React.createElement('a', { href, ...rest }, children);
  MockLink.displayName = 'MockLink';
  return MockLink;
});
jest.mock('framer-motion', () => {
  const React = jest.requireActual('react');
  return {
    AnimatePresence: ({ children }: { children: unknown }) => children,
    motion: { div: React.forwardRef(function MotionDiv(props: Record<string, unknown>, ref: unknown) {
      const { variants, initial, animate, exit, transition, ...rest } = props;
      void variants; void initial; void animate; void exit; void transition;
      return React.createElement('div', { ...rest, ref });
    }) },
  };
});

import { TenantBell } from '@/components/tenant/shared/TenantBell';

describe('tenantNoticeTarget', () => {
  it('opens a notice’s own link, or else the website it names, and nothing outside the organization', () => {
    expect(tenantNoticeTarget({ actionPath: '/tenant/o1/websites/w1/additions/a1', websiteId: 'w2' }, 'o1')).toBe('/tenant/o1/websites/w1/additions/a1');
    expect(tenantNoticeTarget({ websiteId: 'w2', releaseId: 'r' }, 'o1')).toBe('/tenant/o1/websites/w2');
    expect(tenantNoticeTarget({ websiteId: '../../admin' }, 'o1')).toBeNull();
    expect(tenantNoticeTarget({ actionPath: '/admin/portal' }, 'o1')).toBeNull();
    expect(tenantNoticeTarget(null, 'o1')).toBeNull();
  });
});

describe('tenantNoticePath', () => {
  it.each([
    ['/tenant/o1/websites/w1/additions/a1', '/tenant/o1/websites/w1/additions/a1'],
    ['/tenant/o1/governance?tab=pending#x', '/tenant/o1/governance?tab=pending#x'],
  ])('follows %p', (path, out) => {
    expect(tenantNoticePath(path, 'o1')).toBe(out);
  });

  it.each([
    '/tenant/o2/websites/w1',
    '/tenant/o1',
    '/tenant/o1/../o2/websites',
    '/tenant/o1/%2e%2e/o2/x',
    '/admin/portal/additions?id=a1',
    '//evil.example/tenant/o1/x',
    '/\\evil.example',
    'https://evil.example/tenant/o1/x',
    'javascript:alert(1)',
    ' /tenant/o1/x',
    42,
    null,
  ])('does not follow %p', (path) => {
    expect(tenantNoticePath(path, 'o1')).toBeNull();
  });
});

describe('TenantBell', () => {
  let root: Root;
  let host: HTMLDivElement;
  const fetchMock = jest.fn();
  const MINE = [
    { id: 'n1', type: 'ADDITION_PREVIEW_READY', title: 'Preview ready: Water page', body: 'Take a look.', data: { actionPath: '/tenant/o1/websites/w1/additions/a1' }, readAt: null, createdAt: '2026-12-10T10:00:00Z' },
    { id: 'n2', type: 'ADDITION_LIVE', title: 'Somewhere else', body: 'x', data: { actionPath: '/tenant/o2/websites/w9' }, readAt: null, createdAt: '2026-12-10T09:00:00Z' },
  ];
  const answer = (mine: { unread: number; data: unknown[] } | null, governanceUnread = 1) =>
    fetchMock.mockImplementation(async (url: string, init?: { method?: string }) => {
      if (init?.method === 'PATCH') return { ok: true, json: async () => ({ updated: 1 }) };
      if (url.includes('/notifications/governance')) return { ok: true, json: async () => ({ data: [], unreadCount: governanceUnread }) };
      return mine ? { ok: true, json: async () => ({ unreadCount: mine.unread, data: mine.data }) } : { ok: false, json: async () => ({}) };
    });
  const open = async () => act(async () => host.querySelector<HTMLButtonElement>('button[aria-controls]')!.click());

  beforeEach(() => {
    fetchMock.mockReset();
    (global as unknown as { fetch: typeof fetch }).fetch = fetchMock as unknown as typeof fetch;
    answer({ unread: 2, data: MINE });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('counts both lists on the bell, asks only for this organization without its governance copies, and links only inside it', async () => {
    await act(async () => root.render(<TenantBell orgId="o1" />));
    const bell = host.querySelector('button[aria-controls]')!;
    expect(bell.getAttribute('aria-label')).toBe('Notifications, 3 unread');
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications?orgId=o1&exclude=governance&limit=20', expect.objectContaining({ cache: 'no-store' }));

    await open();
    expect(bell.getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('Preview ready: Water page');
    // Only the notice inside this organization is a link; the other can still be pressed to mark it read.
    const links = [...host.querySelectorAll('li a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/tenant/o1/websites/w1/additions/a1']);
    await act(async () => (links[0] as HTMLAnchorElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ ids: ['n1'] }) }));
  });

  it('marks a notice with nowhere to go read when pressed', async () => {
    await act(async () => root.render(<TenantBell orgId="o1" />));
    await open();
    const plain = host.querySelector<HTMLButtonElement>('li button')!;
    expect(plain.textContent).toContain('Somewhere else');
    await act(async () => plain.click());
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ ids: ['n2'] }) }));
  });

  it('marks only what this tab shows, in this organization', async () => {
    await act(async () => root.render(<TenantBell orgId="o1" />));
    await open();
    const markAll = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Mark these read')!;
    await act(async () => markAll.click());
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ all: true, orgId: 'o1', exclude: 'governance' }) }));
  });

  it('opens on the list the badge is counting', async () => {
    answer({ unread: 0, data: [] }, 2);
    await act(async () => root.render(<TenantBell orgId="o1" />));
    await open();
    const pressed = host.querySelector('button[aria-pressed="true"]')!;
    expect(pressed.textContent).toMatch(/^Governance/);
  });

  it('says when the notices could not be loaded, rather than that there are none', async () => {
    answer(null);
    await act(async () => root.render(<TenantBell orgId="o1" />));
    await open();
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent?.startsWith('For you'))!.click());
    expect(host.textContent).toContain('We couldn’t load your notices.');
    expect(host.textContent).not.toContain('Nothing for you here yet.');
  });
});
