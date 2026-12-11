/**
 * MOB-17: contributions. Totals over a chosen window, the newest gifts with
 * shortened names, a CRM problem pointed at the web, and all of it behind the
 * phone's lock.
 */
import { AppState, Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as LocalAuthentication from 'expo-local-authentication';
import type { MobileContributions, MobileContributionTotal, MobileOverview } from '@campaignsites/api-types';
import type { Api } from '@/lib/api';
import { SessionProvider } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';
import { resetSensitiveLock } from '@/lib/sensitive-lock';
import { WorkspaceProvider } from '@/lib/workspace';
import { ThemeProvider } from '@/theme/ThemeProvider';
import Contributions, { money } from '@/app/(app)/contributions';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { Redirect: () => null, useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
const auth = LocalAuthentication.authenticateAsync as jest.Mock;
const level = LocalAuthentication.getEnrolledLevelAsync as jest.Mock;

const total = (over: Partial<MobileContributionTotal> = {}): MobileContributionTotal => ({ raisedCents: 0, count: 0, recurring: 0, refundedCents: 0, refunds: 0, ...over });
const DATA: MobileContributions = {
  totals: {
    day: total({ raisedCents: 5_000, count: 1, recurring: 1 }),
    week: total({ raisedCents: 125_050, count: 12, recurring: 3, refundedCents: 2_500, refunds: 1 }),
    month: total({ raisedCents: 1_000_000, count: 80, recurring: 9 }),
  },
  recent: [
    { id: 'c1', kind: 'donation', amountCents: 5_000, donor: 'Maria G.', recurring: true, at: new Date(Date.now() - 3_600_000).toISOString(), via: 'Main site' },
    { id: 'c2', kind: 'refund', amountCents: 2_500, donor: null, recurring: false, at: new Date(Date.now() - 2 * 86_400_000).toISOString(), via: 'WinRed' },
  ],
  notSynced: 2,
  asOf: new Date().toISOString(),
};

function fakeApi() {
  const overview: MobileOverview = { organization: { id: 'o1', name: 'Jane for Senate', role: 'OWNER' }, theme: { primaryColor: '#1d4ed8', logoUrl: null }, sites: [], votes: { pending: 0, canVote: true } };
  const get = jest.fn(async (path: string) => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [{ id: 'o1', name: 'Jane for Senate', slug: 'jane' }] };
    if (path === '/api/tenant/o1/mobile/overview') return overview;
    if (path === '/api/tenant/o1/mobile/contributions') return DATA;
    throw new Error(`unexpected ${path}`);
  });
  const api: Api = { get: get as Api['get'], post: jest.fn(), put: jest.fn(), del: jest.fn(), patch: jest.fn() };
  return { api, get };
}

const renderIt = (api: Api) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>
          <WorkspaceProvider>
            <Contributions />
          </WorkspaceProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

// Every listener (the lock's, and the private screen's since MOB-35) hears the app's state.
const appListeners: ((s: string) => void)[] = [];
const appState = (s: string) => appListeners.forEach((cb) => cb(s));
beforeEach(() => {
  resetSensitiveLock();
  auth.mockReset().mockResolvedValue({ success: true });
  level.mockReset().mockResolvedValue(3);
  appListeners.length = 0;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, cb) => {
    appListeners.push(cb as (s: string) => void);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  mockStore.clear();
  mockStore.set(
    SESSION_KEY,
    JSON.stringify(
      toStored({
        token: 'tok',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        device: { id: 'dev1', platform: 'ios', name: null },
        user: { id: 'u1', name: 'Ana', email: 'ana@example.com', role: 'USER' },
        signedInWith: 'passkey',
        requiresPasswordChange: false,
        passwordExpired: false,
      }),
    ),
  );
});

describe('contributions', () => {
  it('formats money without empty cents', () => {
    expect(money(125_050)).toBe('$1,250.50');
    expect(money(1_000_000)).toBe('$10,000');
    expect(money(0)).toBe('$0');
  });

  it('asks the phone’s lock first, then shows totals for the chosen period and the newest gifts', async () => {
    const { api, get } = fakeApi();
    await renderIt(api);
    await waitFor(() => expect(auth).toHaveBeenCalled());
    expect(await screen.findByText('$1,250.50')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/api/tenant/o1/mobile/contributions');
    expect(screen.getByText('From 12 donations, 3 recurring.')).toBeTruthy();
    expect(screen.getByText('$25 sent back (1 refund or chargeback).')).toBeTruthy();
    expect(screen.getByText('Maria G.')).toBeTruthy();
    expect(screen.getByText('A donor')).toBeTruthy();
    expect(screen.getByText('−$25')).toBeTruthy();
    expect(screen.getByText('2 contributions didn’t reach your CRM.')).toBeTruthy();

    await fireEvent.press(screen.getByRole('radio', { name: 'Last 30 days' }));
    expect(screen.getByText('$10,000')).toBeTruthy();
    expect(screen.getByText('From 80 donations, 9 recurring.')).toBeTruthy();
  });

  it('stays locked, and loads nothing, until the person unlocks', async () => {
    auth.mockResolvedValueOnce({ success: false, error: 'user_cancel' });
    const { api, get } = fakeApi();
    await renderIt(api);
    expect(await screen.findByText('Contributions are locked')).toBeTruthy();
    // Out of screenshots and the app switcher, locked or not (MOB-35).
    expect(jest.requireActual('expo-screen-capture/build/ExpoScreenCapture').default.preventScreenCapture).toHaveBeenCalled();
    await waitFor(() => expect(auth).toHaveBeenCalledTimes(1));
    expect(get).not.toHaveBeenCalledWith('/api/tenant/o1/mobile/contributions');
    expect(screen.queryByRole('alert')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Unlock'));
    expect(await screen.findByText('$1,250.50')).toBeTruthy();
  });

  it('hides everything while the app is away, and locks again after 5 minutes', async () => {
    const { api } = fakeApi();
    await renderIt(api);
    expect(await screen.findByText('$1,250.50')).toBeTruthy();
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    await act(async () => appState('background'));
    expect(screen.queryByText('Maria G.')).toBeNull();
    clock.mockReturnValue(now + 6 * 60_000);
    auth.mockResolvedValueOnce({ success: false, error: 'user_cancel' });
    await act(async () => appState('active'));
    await waitFor(() => expect(auth).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Contributions are locked')).toBeTruthy();
    clock.mockRestore();
  });

  it('opens on a phone with no screen lock, and says it can’t be locked', async () => {
    level.mockResolvedValue(0);
    const { api } = fakeApi();
    await renderIt(api);
    expect(await screen.findByText(/This phone has no screen lock/)).toBeTruthy();
    expect(await screen.findByText('$1,250.50')).toBeTruthy();
    expect(auth).not.toHaveBeenCalled();
    expect(Platform.OS).not.toBe('web');
  });
});
