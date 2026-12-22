/**
 * PUSH-10/PUSH-11: what the app's live tests share. A fake WebSocket the test
 * speaks for, the phone's AppState driven by the test, the app's socket signed
 * in, and a campaign screen inside the app's providers. Tests only: nothing in
 * the app imports this. (Module mocks stay in each test file: Jest hoists them.)
 */
import type { ReactNode } from 'react';
import { AppState } from 'react-native';
import { act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Api } from '@/lib/api';
import { live } from '@/lib/live';
import type { SocketLike } from '@/lib/live';
import { SessionProvider } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';
import { WorkspaceProvider } from '@/lib/workspace';
import { ThemeProvider } from '@/theme/ThemeProvider';

export class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  sent: Record<string, unknown>[] = [];
  closed: { code?: number; reason?: string } | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  /** Closed by the app: its `onclose` comes later, as a phone's does (the next turn of the loop). */
  close(code?: number, reason?: string) {
    if (this.closed) return;
    this.closed = { code, reason };
    setTimeout(() => this.onclose?.({ code: code ?? 1000 }), 0);
  }
  /** The server says something. */
  says(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  /** The server closes it. */
  ends(code: number) {
    this.onclose?.({ code });
  }
  /** Every topic it was asked to listen for, and not asked to stop. */
  listening(): string[] {
    const on = new Set<string>();
    for (const m of this.sent) {
      ((m.subscribe as string[]) ?? []).forEach((t) => on.add(t));
      ((m.unsubscribe as string[]) ?? []).forEach((t) => on.delete(t));
    }
    return [...on];
  }
}

export const latest = () => FakeSocket.all[FakeSocket.all.length - 1];

/** Fake time moves on, and what it set off settles. */
export const tick = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

/** The server, through the current socket, inside act. */
export const says = (m: object) => act(async () => latest().says(m));
export const ends = (code: number) => act(async () => latest().ends(code));

/**
 * The phone's AppState, driven by the test: the app's socket and each screen hear it, in the order
 * they asked. `restore` puts the real one back.
 */
export function drivenAppState() {
  const handlers = new Set<(s: string) => void>();
  let now = 'active';
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, fn: (s: string) => void) => {
    handlers.add(fn);
    return { remove: () => void handlers.delete(fn) };
  }) as unknown as typeof AppState.addEventListener);
  const real = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => now });
  return {
    go: (next: string) =>
      act(async () => {
        now = next;
        [...handlers].forEach((f) => f(next));
      }),
    /** The same, outside act: for a test already inside one. */
    set: (next: string) => {
      now = next;
      [...handlers].forEach((f) => f(next));
    },
    restore: () => {
      spy.mockRestore();
      if (real) Object.defineProperty(AppState, 'currentState', real);
      else delete (AppState as { currentState?: unknown }).currentState;
    },
  };
}

/** Before each test: a fresh fake socket class, in place of the phone's. */
export function useFakeSockets() {
  FakeSocket.all = [];
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
}

/** The app's socket, signed in under a ticket route that always answers. */
export function goLive(checkSession: () => Promise<boolean> = async () => true) {
  live.setSession({
    api: { post: async () => ({ ticket: `T${FakeSocket.all.length + 1}` }) } as unknown as Api,
    baseUrl: 'https://campaign-sites.com',
    checkSession,
  });
}

/** A signed-in session in the phone's secure store, as the app keeps it. */
export function storeSession(store: Map<string, string>, signedInWith: 'password' | 'passkey' = 'password') {
  store.set(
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

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

/** A campaign screen inside the app's providers: its session (over `api`, or the app's own client) and workspace. */
export function inApp(api: Api | undefined, children: ReactNode) {
  return (
    <SafeAreaProvider initialMetrics={frame}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>
          <WorkspaceProvider>{children}</WorkspaceProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
