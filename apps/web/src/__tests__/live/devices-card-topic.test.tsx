/**
 * PUSH-12: the phones card hears the phones it shows. On a user's admin page those are that
 * user's (their admin page topic), not the viewing admin's own `devices`.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { topics } from '@/lib/live-topics';

const mockHeard: (readonly string[] | undefined)[] = [];
jest.mock('@/lib/live', () => ({
  ...jest.requireActual('@/lib/live'),
  useLiveRefresh: (_refresh: unknown, opts: { topics?: readonly string[] } = {}) => void mockHeard.push(opts.topics),
}));
jest.mock('@/components/ui/Dialogs', () => ({ useDialogs: () => ({}) }));
jest.mock('@/components/admin/shared/ToastContext', () => ({ useToast: () => ({}) }));

import { MobileDevicesCard } from '@/components/admin/devices/MobileDevicesCard';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  mockHeard.length = 0;
  (globalThis as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, json: async () => ({ devices: [] }) }));
});

async function shown(el: React.ReactElement) {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(el));
  act(() => root.unmount());
}

it("on a user's admin page it hears that user's page, not the viewing admin's own devices", async () => {
  await shown(<MobileDevicesCard mode="admin" userId="u1" userName="Jo" canSignOut />);
  expect(mockHeard.at(-1)).toEqual([topics.admin.user('u1')]);
});

it('on your own profile it hears your devices', async () => {
  await shown(<MobileDevicesCard mode="self" />);
  expect(mockHeard.at(-1)).toEqual([topics.me.devices]);
});
