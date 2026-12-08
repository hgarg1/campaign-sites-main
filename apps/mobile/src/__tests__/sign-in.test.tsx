import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Api } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { SessionProvider } from '@/lib/session';
import { PASSWORD_CHANGE_MESSAGE } from '@/lib/session-store';
import { ThemeProvider } from '@/theme/ThemeProvider';
import SignIn from '@/app/sign-in';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));
jest.mock('expo-router', () => ({ Redirect: () => null }));
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));

const session = {
  token: 'tok',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  device: { id: 'dev1', platform: 'ios', name: null },
  user: { id: 'u1', name: 'Ana', email: 'ana@example.com', role: 'USER' },
  signedInWith: 'password' as const,
  requiresPasswordChange: false,
  passwordExpired: false,
};

async function renderWith(api: Api) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>
          <SignIn />
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

const fakeApi = (post: jest.Mock): Api => ({ get: jest.fn().mockResolvedValue({ organizations: [] }), post, put: jest.fn(), del: jest.fn(), patch: jest.fn() });

beforeEach(() => mockStore.clear());

it('asks for both fields before calling the server', async () => {
  const post = jest.fn();
  await renderWith(fakeApi(post));
  await fireEvent.press(await screen.findByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Enter your email and password.')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it('shows the server’s answer when sign-in fails', async () => {
  const post = jest.fn().mockRejectedValue(new ApiError('Invalid email or password.', 401));
  await renderWith(fakeApi(post));
  await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'wrong');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Invalid email or password.')).toBeTruthy();
  expect(post.mock.calls[0][0]).toBe('/api/mobile/auth/login');
  expect(post.mock.calls[0][1]).toMatchObject({ email: 'ana@example.com', password: 'wrong', device: { platform: 'ios' } });
});

it('keeps the session in secure storage on success', async () => {
  const post = jest.fn().mockResolvedValue(session);
  await renderWith(fakeApi(post));
  await fireEvent.changeText(await screen.findByLabelText('Email'), ' ana@example.com ');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'right');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(mockStore.get('campaignsites.session')).toBeDefined());
  expect(JSON.parse(mockStore.get('campaignsites.session')!)).toMatchObject({ token: 'tok', deviceId: 'dev1' });
  expect(post.mock.calls[0][1].email).toBe('ana@example.com');
});

it('does not keep a session whose password must be changed first, and signs that device out', async () => {
  const post = jest.fn().mockImplementation(async (path: string) => (path === '/api/mobile/auth/login' ? { ...session, requiresPasswordChange: true } : { success: true }));
  await renderWith(fakeApi(post));
  await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'temporary');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText(PASSWORD_CHANGE_MESSAGE)).toBeTruthy();
  expect(post).toHaveBeenCalledWith('/api/mobile/auth/logout', {}, { token: 'tok' });
  expect(mockStore.get('campaignsites.session')).toBeUndefined();
});

it('shows the server’s refusal of a password that must be changed first, and keeps nothing', async () => {
  const message = 'Your password has to be changed before you can sign in. Change it at campaign-sites.com, then sign in here with the new one.';
  const post = jest.fn().mockRejectedValue(new ApiError(message, 403, 'password_change_required'));
  await renderWith(fakeApi(post));
  await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'temporary');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(mockStore.get('campaignsites.session')).toBeUndefined();
});

it('names the previous device at the next sign-in, so the server signs it out', async () => {
  mockStore.set('campaignsites.deviceId', 'olddevice1');
  const post = jest.fn().mockResolvedValue(session);
  await renderWith(fakeApi(post));
  await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'right');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0][1].device.previousDeviceId).toBe('olddevice1');
});
