/**
 * The preloader: it takes over from the native launch screen once drawn, stays
 * while the session is restored, and hands over to the first screen. Never
 * longer than the work, except a short minimum; never past its cap; a calm
 * line when it is slow; still under Reduce Motion. And the root layout uses
 * the launch screen as it should.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { AccessibilityInfo, Animated, BackHandler, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import * as SplashScreen from 'expo-splash-screen';
import type { Api } from '@/lib/api';
import { Loading } from '@/components/Loading';
import { LAUNCH_BLUE, MARK_SIZE, PRELOADER, Preloader } from '@/components/Preloader';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SessionProvider, useSession } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';

jest.mock('expo-splash-screen', () => ({
  hideAsync: jest.fn(async () => undefined),
  preventAutoHideAsync: jest.fn(async () => true),
  setOptions: jest.fn(),
}));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));
// The status bar it asks for, as something a test can see.
jest.mock('expo-status-bar', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return { StatusBar: ({ style }: { style: string }) => <MockText testID="status-bar">{style}</MockText> };
});
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));

const hide = SplashScreen.hideAsync as jest.Mock;
const advance = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const drawn = () => fireEvent(screen.getByTestId('preloader'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
// Handing over, it is hidden from screen readers too: found with what is hidden.
const holding = () => screen.getByTestId('preloader', { includeHiddenElements: true }).props.pointerEvents === 'auto';

/** A signed-in session in the phone's secure store, as the app keeps it. */
function storeSession(store: Map<string, string>) {
  const session = {
    token: 'tok',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    device: { id: 'dev1', platform: 'ios', name: null },
    user: { id: 'u1', name: 'Ana', email: 'ana@example.com', role: 'USER' },
    signedInWith: 'password',
    requiresPasswordChange: false,
    passwordExpired: false,
  } as const;
  store.set(SESSION_KEY, JSON.stringify(toStored(session as unknown as Parameters<typeof toStored>[0])));
}

/** The app's root, as far as the preloader goes: the first screen under it, and the session it waits on. */
function App({ onDone }: { onDone?: () => void }) {
  const { restored, state, meProblem } = useSession();
  const [preloading, setPreloading] = useState(true);
  return (
    <>
      <Text>{`first screen: ${state.status}${state.status === 'signedIn' ? `, me ${state.me ? 'known' : 'not yet'}` : ''}${meProblem ? `, ${meProblem.offline ? 'offline' : 'failed'}` : ''}`}</Text>
      {preloading ? (
        <Preloader
          ready={restored}
          onDone={() => {
            onDone?.();
            setPreloading(false);
          }}
        />
      ) : null}
    </>
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockStore.clear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  // As React Native's test setup has it: Reduce Motion off.
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockImplementation(() => Promise.resolve(false));
});

describe('before Reduce Motion is known (the very first launch)', () => {
  // First in the file: nothing has heard the setting yet.
  it('nothing moves: a still mark, no arc, no shimmer; motion starts once it is known to be welcome', async () => {
    const asked: ((on: boolean) => void)[] = [];
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockImplementation(() => new Promise((resolve) => void asked.push(resolve)));
    const loop = jest.spyOn(Animated, 'loop');
    await render(
      <ThemeProvider>
        <Loading label="Loading votes" />
        <Preloader ready={false} onDone={jest.fn()} />
      </ThemeProvider>,
    );
    await drawn();
    await advance(PRELOADER.minHold);
    expect(loop).not.toHaveBeenCalled();
    expect(screen.queryByTestId('preloader.ring')).toBeNull();
    expect(screen.getByTestId('loading', { includeHiddenElements: true })).toHaveStyle({ opacity: 1 });

    await act(async () => asked.forEach((answer) => answer(false)));
    await advance(0);
    // The loader's breath, the mark's breath and the arc's turn.
    expect(loop).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('preloader.ring')).toBeTruthy();
  });
});

describe('the preloader', () => {
  it('continues the launch screen: its blue, its mark at its size, and a name for screen readers', async () => {
    await render(<Preloader ready={false} onDone={jest.fn()} />);
    expect(screen.getByTestId('preloader')).toHaveStyle({ backgroundColor: LAUNCH_BLUE });
    expect(LAUNCH_BLUE).toBe('#2563eb');
    expect(screen.getByTestId('preloader.mark')).toHaveStyle({ width: MARK_SIZE, height: MARK_SIZE });
    const config = readFileSync(join(__dirname, '..', '..', 'app.config.ts'), 'utf8');
    expect(config).toContain(`imageWidth: ${MARK_SIZE}`);
    expect(config).toContain(`const PLATFORM_BLUE = '${LAUNCH_BLUE}'`);
    expect(screen.getByLabelText('Loading CampaignSites')).toBeTruthy();
  });

  it('hides the native launch screen only once it is drawn, and only once', async () => {
    await render(<Preloader ready={false} onDone={jest.fn()} />);
    await advance(100);
    expect(hide).not.toHaveBeenCalled();
    await drawn();
    expect(hide).toHaveBeenCalledTimes(1);
    await drawn();
    await advance(PRELOADER.drawnFallback);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it('never leaves the launch screen up should its layout not be reported', async () => {
    await render(<Preloader ready={false} onDone={jest.fn()} />);
    await advance(PRELOADER.drawnFallback - 1);
    expect(hide).not.toHaveBeenCalled();
    await advance(1);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it('stays while the stored session is read', async () => {
    storeSession(mockStore);
    let read: (v: string | null) => void = () => undefined;
    jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise((resolve) => (read = resolve)));
    const done = jest.fn();
    await render(
      <SessionProvider apiOverride={{ get: jest.fn(() => new Promise(() => undefined)), post: jest.fn() } as unknown as Api}>
        <App onDone={done} />
      </SessionProvider>,
    );
    await drawn();
    await advance(2000);
    expect(holding()).toBe(true);
    await act(async () => read(mockStore.get(SESSION_KEY) ?? null));
    await advance(0);
    expect(holding()).toBe(false);
    await advance(PRELOADER.exit);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('hands over once the stored session is read, signed in, without waiting on the server: who the person is loads under it', async () => {
    storeSession(mockStore);
    let answer: (me: unknown) => void = () => undefined;
    const get = jest.fn((path: string) => (path === '/api/auth/me' ? new Promise((resolve) => (answer = resolve)) : Promise.reject(new Error(path))));
    const api = { get, post: jest.fn() } as unknown as Api;
    const done = jest.fn();
    await render(
      <SessionProvider apiOverride={api}>
        <App onDone={done} />
      </SessionProvider>,
    );
    await drawn();
    // Signed in from the store, the server asked: its answer (a slow network) isn't waited for.
    await advance(PRELOADER.minHold);
    await advance(0);
    expect(get).toHaveBeenCalledWith('/api/auth/me');
    expect(holding()).toBe(false);
    await advance(PRELOADER.exit);
    expect(done).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('preloader')).toBeNull();
    expect(screen.getByText('first screen: signedIn, me not yet')).toBeTruthy();

    await act(async () => answer({ id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [] }));
    expect(screen.getByText('first screen: signedIn, me known')).toBeTruthy();
  });

  it('with no stored session, hands over to sign-in as soon as its minimum is up', async () => {
    const done = jest.fn();
    await render(
      <SessionProvider apiOverride={{ get: jest.fn(), post: jest.fn() } as unknown as Api}>
        <App onDone={done} />
      </SessionProvider>,
    );
    await drawn();
    await advance(PRELOADER.minHold - 1);
    // Drawn beneath it already, and kept from screen readers while it covers it.
    expect(screen.queryByText('first screen: signedOut')).toBeNull();
    expect(screen.getByText('first screen: signedOut', { includeHiddenElements: true })).toBeTruthy();
    expect(holding()).toBe(true);
    await advance(1);
    expect(holding()).toBe(false);
    await advance(PRELOADER.exit);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('holds a quick start for its minimum only, counted from when it was drawn', async () => {
    const done = jest.fn();
    await render(<Preloader ready onDone={done} />);
    // Not drawn yet: nothing is counted, nothing hands over.
    await advance(300);
    expect(holding()).toBe(true);
    await drawn();
    await advance(PRELOADER.minHold - 1);
    expect(holding()).toBe(true);
    await advance(1);
    expect(holding()).toBe(false);
    await advance(PRELOADER.exit - 1);
    expect(done).not.toHaveBeenCalled();
    await advance(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('says it is still connecting after a while, calmly, and gives way at its cap however slow the network', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const done = jest.fn();
    await render(<Preloader ready={false} onDone={done} />);
    await drawn();
    await advance(PRELOADER.slow - 1);
    expect(screen.queryByText('Still connecting…')).toBeNull();
    await advance(1);
    expect(screen.getByText('Still connecting…', { includeHiddenElements: true })).toBeTruthy();
    // Heard once: in the mark's name, and (VoiceOver) said as it appears.
    expect(screen.getByLabelText('Loading CampaignSites. Still connecting')).toBeTruthy();
    expect(announce.mock.calls.length).toBeLessThanOrEqual(1);
    await advance(PRELOADER.maxHold - PRELOADER.slow - 1);
    expect(holding()).toBe(true);
    await advance(1);
    await advance(0);
    expect(holding()).toBe(false);
    await advance(PRELOADER.exit);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('swallows Android’s back button while it holds, and lets it through once it hands over', async () => {
    const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    const remove = jest.fn();
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.push(handler);
      return { remove };
    });
    const { rerender } = await render(<Preloader ready={false} onDone={jest.fn()} />);
    await drawn();
    expect(handlers).toHaveLength(1);
    expect(handlers[0]({} as never)).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    await rerender(<Preloader ready onDone={jest.fn()} />);
    await advance(PRELOADER.minHold);
    expect(holding()).toBe(false);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('keeps the status bar light until the blue has gone', async () => {
    const done = jest.fn();
    await render(<Preloader ready onDone={done} />);
    await drawn();
    await advance(PRELOADER.minHold);
    expect(holding()).toBe(false);
    // Handing over: the blue still fading, the icons still white.
    await advance(PRELOADER.exit - 1);
    expect(screen.getByTestId('status-bar', { includeHiddenElements: true })).toHaveTextContent('light');
    await advance(1);
    expect(done).toHaveBeenCalled();
  });

  it('animates on the native driver only, and stops when it goes', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    const stops: jest.Mock[] = [];
    const realLoop = Animated.loop;
    jest.spyOn(Animated, 'loop').mockImplementation((...args) => {
      const a = realLoop(...args);
      const stop = jest.fn(() => a.stop());
      stops.push(stop);
      return { ...a, stop };
    });
    const done = jest.fn();
    const { rerender } = await render(<Preloader ready={false} onDone={done} />);
    await drawn();
    await advance(PRELOADER.minHold);
    // The mark breathes and the arc turns.
    expect(stops).toHaveLength(2);
    expect(stops.every((s) => s.mock.calls.length === 0)).toBe(true);
    await rerender(<Preloader ready onDone={done} />);
    await advance(0);
    // Handing over: the loops stop.
    expect(stops.every((s) => s.mock.calls.length > 0)).toBe(true);
    expect(timing.mock.calls.length).toBeGreaterThan(0);
    expect(timing.mock.calls.every(([, config]) => config.useNativeDriver === true)).toBe(true);
  });

  it('holds still under Reduce Motion: no breathing, no arc, and a short crossfade to hand over', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const loop = jest.spyOn(Animated, 'loop');
    const done = jest.fn();
    const { rerender } = await render(<Preloader ready={false} onDone={done} />);
    await advance(0);
    await drawn();
    await advance(PRELOADER.slow);
    expect(loop).not.toHaveBeenCalled();
    expect(screen.queryByTestId('preloader.ring')).toBeNull();
    expect(screen.getByTestId('preloader.mark')).toBeTruthy();
    // Its slow line appears without moving in.
    expect(screen.getByText('Still connecting…', { includeHiddenElements: true })).toBeTruthy();

    await rerender(<Preloader ready onDone={done} />);
    await advance(0);
    expect(holding()).toBe(false);
    expect(PRELOADER.reducedExit).toBeLessThan(PRELOADER.exit);
    await advance(PRELOADER.reducedExit);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('the ready signal (lib/session `restored`)', () => {
  /** The real API client, its server answering with `respond`. */
  async function launch(respond: () => Promise<Response>) {
    jest.spyOn(globalThis, 'fetch').mockImplementation(respond);
    await render(
      <SessionProvider>
        <App />
      </SessionProvider>,
    );
    await drawn();
    await advance(0);
  }
  const answered = (status: number) => async () => ({ ok: false, status, json: async () => ({ error: 'Unauthorized' }), headers: { get: () => null } }) as unknown as Response;

  it('is given on a 401: the session has ended, and sign-in shows', async () => {
    storeSession(mockStore);
    await launch(answered(401));
    expect(screen.getByText('first screen: signedOut', { includeHiddenElements: true })).toBeTruthy();
    await advance(PRELOADER.minHold);
    expect(holding()).toBe(false);
  });

  it('is given offline: still signed in, who the person is not yet known, and said to be offline', async () => {
    storeSession(mockStore);
    await launch(() => Promise.reject(new TypeError('Network request failed')));
    expect(screen.getByText('first screen: signedIn, me not yet, offline', { includeHiddenElements: true })).toBeTruthy();
    await advance(PRELOADER.minHold);
    expect(holding()).toBe(false);
  });

  it('is given on a server error, which is said', async () => {
    storeSession(mockStore);
    await launch(answered(503));
    expect(screen.getByText('first screen: signedIn, me not yet, failed', { includeHiddenElements: true })).toBeTruthy();
    await advance(PRELOADER.minHold);
    expect(holding()).toBe(false);
  });

  it('is given when the secure store can’t be read: signed out', async () => {
    storeSession(mockStore);
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('keystore'));
    await launch(answered(500));
    expect(screen.getByText('first screen: signedOut', { includeHiddenElements: true })).toBeTruthy();
    await advance(PRELOADER.minHold);
    expect(holding()).toBe(false);
  });
});

describe('the root layout and the launch screen', () => {
  const root = readFileSync(join(__dirname, '..', 'app', '_layout.tsx'), 'utf8');

  it('keeps the launch screen up from the start, and fades it into the preloader', () => {
    // In the module's own scope, before anything draws (expo-splash-screen's advice).
    expect(root).toMatch(/^void SplashScreen\.preventAutoHideAsync\(\)/m);
    expect(root).toContain('SplashScreen.setOptions({ fade: true');
    // The preloader waits on the session's restore and covers the first screen until it hands over.
    expect(root).toContain('<Preloader ready={restored} onDone={preloaded} />');
  });

  it('never leaves the launch screen over an error', () => {
    const boundary = root.slice(root.indexOf('export function ErrorBoundary'));
    expect(boundary).toContain('SplashScreen.hideAsync()');
  });
});
