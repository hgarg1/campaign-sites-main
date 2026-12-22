/**
 * MOB-15: notification preferences, and adding a passkey from the phone.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { NotificationSettings } from '@campaignsites/api-types';
import type { Api } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { SessionProvider } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';
import { ThemeProvider } from '@/theme/ThemeProvider';
import NotificationPreferences from '@/app/(app)/settings/notifications';
import { PasskeyOffer } from '@/components/PasskeyOffer';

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
jest.mock('@/lib/push', () => ({ currentPushState: jest.fn(async () => 'denied') }));
jest.mock('@/lib/passkey', () => {
  class PasskeyCancelled extends Error {}
  return { PasskeyCancelled, passkeysAvailable: () => true, getPasskeyAssertion: jest.fn(), createPasskey: jest.fn() };
});

const passkey = jest.requireMock('@/lib/passkey') as { createPasskey: jest.Mock; PasskeyCancelled: new () => Error };

function fakeApi(settings: NotificationSettings, needsPassword = false) {
  let current = settings;
  const get = jest.fn(async (path: string) => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [] };
    if (path === '/api/notifications/settings') return current;
    if (path === '/api/mobile/passkey/register') return { needsPassword };
    throw new Error(`unexpected ${path}`);
  });
  const patch = jest.fn(async (_path: string, body: Partial<NotificationSettings>) => (current = { ...current, ...body }));
  const post = jest.fn(async (_path: string, body: { step: string; password?: string }) => {
    if (body.step === 'options') {
      if (needsPassword && body.password !== 'right') throw new ApiError('That isn’t your password. Try again.', 403);
      return { options: { challenge: 'c1', rp: { id: 'campaign-sites.com', name: 'CampaignSites' } }, registrationToken: 'rt-1' };
    }
    return { ok: true };
  });
  const api: Api = { get: get as Api['get'], post: post as unknown as Api['post'], put: jest.fn(), del: jest.fn(), patch: patch as unknown as Api['patch'] };
  return { api, get, patch, post };
}

const wrap = (api: Api, children: React.ReactNode) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>{children}</SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

function signIn(signedInWith: 'password' | 'passkey') {
  mockStore.set(
    SESSION_KEY,
    JSON.stringify(
      toStored({
        token: 'tok',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        device: { id: 'dev1', platform: 'ios', name: null },
        user: { id: 'u1', name: 'Ana', email: 'ana@example.com', role: 'USER' },
        signedInWith,
        requiresPasswordChange: false,
        passwordExpired: false,
      }),
    ),
  );
}

beforeEach(() => {
  mockStore.clear();
  signIn('password');
  passkey.createPasskey.mockReset();
});

describe('notification preferences', () => {
  it('turns a kind off everywhere, keeping kinds the app does not show', async () => {
    const { api, patch } = fakeApi({ inApp: true, push: true, disabledTypes: ['INTAKE_SUBMITTED'] });
    await wrap(api, <NotificationPreferences />);
    await fireEvent(await screen.findByLabelText('A build failed'), 'valueChange', false);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/api/notifications/settings', { disabledTypes: ['INTAKE_SUBMITTED', 'WEBSITE_BUILD_FAILED'] }));
    expect(screen.getByLabelText('A build failed').props.value).toBe(false);
    await fireEvent(screen.getByLabelText('A build failed'), 'valueChange', true);
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith('/api/notifications/settings', { disabledTypes: ['INTAKE_SUBMITTED'] }));
  });

  it('turns push off, and says when the phone itself blocks notifications', async () => {
    const { api, patch } = fakeApi({ inApp: true, push: true, disabledTypes: [] });
    await wrap(api, <NotificationPreferences />);
    expect(await screen.findByText(/off for CampaignSites in this phone’s settings/)).toBeTruthy();
    await fireEvent(screen.getByLabelText('Push notifications'), 'valueChange', false);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/api/notifications/settings', { push: false }));
    expect(screen.queryByText(/off for CampaignSites in this phone’s settings/)).toBeNull();
  });

  it('puts a switch back and says so when the change is refused', async () => {
    const { api, patch } = fakeApi({ inApp: true, push: true, disabledTypes: [] });
    patch.mockRejectedValueOnce(new ApiError('You are offline. Showing what was loaded.', 0));
    await wrap(api, <NotificationPreferences />);
    await fireEvent(await screen.findByLabelText('Your vote is needed'), 'valueChange', false);
    expect(await screen.findByText('You are offline. Showing what was loaded.')).toBeTruthy();
    expect(screen.getByLabelText('Your vote is needed').props.value).toBe(true);
  });
});

describe('adding a passkey', () => {
  it('makes one on the phone and saves it with the server’s token', async () => {
    passkey.createPasskey.mockResolvedValue({ id: 'cred', response: { attestationObject: 'a' } });
    const { api, post } = fakeApi({ inApp: true, push: true, disabledTypes: [] });
    await wrap(api, <PasskeyOffer where="more" />);
    await fireEvent.press(await screen.findByLabelText('Add a passkey'));
    expect(await screen.findByText(/A passkey is set up/)).toBeTruthy();
    expect(passkey.createPasskey).toHaveBeenCalledWith({ challenge: 'c1', rp: { id: 'campaign-sites.com', name: 'CampaignSites' } });
    expect(post).toHaveBeenCalledWith('/api/mobile/passkey/register', { step: 'options', password: undefined });
    expect(post).toHaveBeenLastCalledWith('/api/mobile/passkey/register', {
      step: 'verify',
      registrationToken: 'rt-1',
      response: { id: 'cred', response: { attestationObject: 'a' } },
    });
  });

  it('asks for the password when the sign-in is old, and keeps asking until it is right', async () => {
    passkey.createPasskey.mockResolvedValue({ id: 'cred' });
    const { api, post } = fakeApi({ inApp: true, push: true, disabledTypes: [] }, true);
    await wrap(api, <PasskeyOffer where="more" />);
    await fireEvent.press(await screen.findByLabelText('Add a passkey'));
    await fireEvent.changeText(await screen.findByLabelText('Password'), 'wrong');
    await fireEvent.press(screen.getByLabelText('Continue'));
    expect(await screen.findByText('That isn’t your password. Try again.')).toBeTruthy();
    expect(passkey.createPasskey).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'right');
    await fireEvent.press(screen.getByLabelText('Continue'));
    expect(await screen.findByText(/A passkey is set up/)).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/api/mobile/passkey/register', { step: 'options', password: 'right' });
  });

  it('is offered once on Home: Not now puts it away, and backing out of the phone’s prompt is not an error', async () => {
    passkey.createPasskey.mockRejectedValue(new passkey.PasskeyCancelled());
    const { api, post } = fakeApi({ inApp: true, push: true, disabledTypes: [] });
    const view = await wrap(api, <PasskeyOffer where="home" />);
    await fireEvent.press(await screen.findByLabelText('Add a passkey'));
    await waitFor(() => expect(passkey.createPasskey).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(post).not.toHaveBeenCalledWith('/api/mobile/passkey/register', expect.objectContaining({ step: 'verify' }));
    await fireEvent.press(screen.getByLabelText('Not now'));
    expect(screen.queryByLabelText('Add a passkey')).toBeNull();
    await view.unmount();
    await wrap(api, <PasskeyOffer where="home" />);
    await waitFor(() => expect(mockStore.get('passkey-offer-u1')).toBe('dismissed'));
    expect(screen.queryByLabelText('Add a passkey')).toBeNull();
  });

  it('is not offered to someone who signed in with a passkey', async () => {
    signIn('passkey');
    const { api } = fakeApi({ inApp: true, push: true, disabledTypes: [] });
    await wrap(api, <PasskeyOffer where="more" />);
    await waitFor(() => expect(screen.queryByText('Loading')).toBeNull());
    expect(screen.queryByLabelText('Add a passkey')).toBeNull();
  });
});
