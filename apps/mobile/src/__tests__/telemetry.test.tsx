/**
 * MOB-13: usage analytics and crash reports (src/lib/telemetry.ts). What is
 * sent, when nothing is, and that every control in the app is counted.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as Sentry from '@sentry/react-native';
import {
  __test,
  describeUse,
  initCrashReports,
  resetTelemetry,
  resetTelemetryForTests,
  screenName,
  screenView,
  setSharingUsage,
  startTelemetry,
  textSize,
  track,
  type UsageClient,
} from '@/lib/telemetry';

// jest.mock calls are hoisted above these imports.

jest.mock('@sentry/react-native', () => ({ init: jest.fn(), close: jest.fn(async () => undefined), addBreadcrumb: jest.fn(), captureException: jest.fn() }));
jest.mock('@/lib/secure-storage', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    readSecure: jest.fn(async (k: string) => store.get(k) ?? null),
    readSecureSync: jest.fn((k: string) => store.get(k) ?? null),
    writeSecure: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteSecure: jest.fn(async (k: string) => void store.delete(k)),
  };
});


const store = (jest.requireMock('@/lib/secure-storage') as { __store: Map<string, string> }).__store;

function fakeClient() {
  const calls: [string, ...unknown[]][] = [];
  const client: UsageClient = {
    capture: (e, p) => void calls.push(['capture', e, p]),
    screen: (n) => void calls.push(['screen', n]),
    register: (p) => void calls.push(['register', p]),
    reset: () => void calls.push(['reset']),
    optIn: () => void calls.push(['optIn']),
    optOut: () => void calls.push(['optOut']),
    flush: () => void calls.push(['flush']),
  };
  return { client, calls };
}

beforeEach(() => {
  resetTelemetryForTests();
  store.clear();
  jest.clearAllMocks();
});

describe('screen names', () => {
  it('drop route groups and keep dynamic segments as patterns, so no id is sent', () => {
    expect(screenName(['(app)', '(tabs)'])).toBe('home');
    expect(screenName(['(app)', '(tabs)', 'sites'])).toBe('sites');
    expect(screenName(['(app)', 'proposal', '[id]'])).toBe('proposal/[id]');
    expect(screenName(['sign-in'])).toBe('sign-in');
  });

  it('bucket the text size', () => {
    expect([0.85, 1, 1.3, 2].map(textSize)).toEqual(['small', 'default', 'large', 'largest']);
  });
});

describe('usage', () => {
  it('counts screens, time on each and taps; sends what happened while it started', async () => {
    const { client, calls } = fakeClient();
    describeUse({ workspace_role: 'ADMIN' });
    screenView('home', 0);
    await startTelemetry({ client });
    expect(calls.slice(0, 3)).toEqual([['optIn'], ['register', { workspace_role: 'ADMIN' }], ['screen', 'home']]);

    track('home.votes');
    screenView('votes', 12_340);
    screenView('votes', 13_000); // the same screen again is not a new view
    expect(calls.slice(3)).toEqual([
      ['capture', 'tap', { control: 'home.votes', screen: 'home' }],
      ['capture', 'screen_time', { screen: 'home', seconds: 12.3 }],
      ['screen', 'votes'],
    ]);
  });

  it('stops the clock while the app is in the background', async () => {
    const { client, calls } = fakeClient();
    await startTelemetry({ client });
    screenView('sites', 0);
    __test.onAppState('background', 5_000);
    __test.onAppState('active', 600_000);
    screenView('home', 602_000);
    const times = calls.filter((c) => c[1] === 'screen_time').map((c) => c[2]);
    expect(times).toEqual([
      { screen: 'sites', seconds: 5 },
      { screen: 'sites', seconds: 2 },
    ]);
    expect(calls).toContainEqual(['flush']);
  });

  it('caps a screen left open on a phone set down at 30 minutes', async () => {
    const { client, calls } = fakeClient();
    await startTelemetry({ client });
    screenView('home', 0);
    screenView('sites', 5 * 60 * 60 * 1000);
    expect(calls).toContainEqual(['capture', 'screen_time', { screen: 'home', seconds: 1800 }]);
  });

  it('sends nothing once the person turns sharing off, and remembers it', async () => {
    const { client, calls } = fakeClient();
    await startTelemetry({ client });
    await setSharingUsage(false);
    expect(calls).toContainEqual(['optOut']);
    const before = calls.length;
    screenView('sites', 0);
    track('sites.share');
    expect(calls.length).toBe(before);

    resetTelemetryForTests();
    const next = fakeClient();
    await startTelemetry({ client: next.client });
    expect(next.calls).toEqual([['optOut']]);
  });

  it('gives the next person on the phone a new id after sign-out', async () => {
    const { client, calls } = fakeClient();
    await startTelemetry({ client });
    resetTelemetry();
    expect(calls).toContainEqual(['reset']);
  });

  it('without a PostHog key, nothing is sent and nothing breaks', async () => {
    await startTelemetry({ client: null });
    expect(() => {
      screenView('home');
      track('home.votes');
    }).not.toThrow();
  });
});

describe('crash reports', () => {
  it('start without personal data, drop console and touch breadcrumbs, and only send while sharing is on', async () => {
    expect(initCrashReports('https://key@o1.ingest.sentry.io/1')).toBe(true);
    const options = (Sentry.init as jest.Mock).mock.calls[0][0];
    expect(options).toMatchObject({ sendDefaultPii: false, tracesSampleRate: 0, enableAutoSessionTracking: false });
    expect(options.beforeBreadcrumb({ category: 'console' })).toBeNull();
    expect(options.beforeBreadcrumb({ category: 'touch' })).toBeNull();
    expect(options.beforeBreadcrumb({ category: 'navigation' })).toEqual({ category: 'navigation' });
    const event = { user: { email: 'x@example.com' }, request: { url: 'u' }, message: 'boom' };
    expect(options.beforeSend(event)).toEqual({ message: 'boom' });

    await setSharingUsage(false);
    expect(Sentry.close).toHaveBeenCalled();
    expect(options.beforeSend({ message: 'later' })).toBeNull();
  });

  it('do not start at all when the person turned sharing off, or without a DSN', () => {
    expect(initCrashReports(undefined)).toBe(false);
    store.set('telemetry-choice', 'off');
    expect(initCrashReports('https://key@o1.ingest.sentry.io/1')).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });
});

describe('every control is counted', () => {
  const SRC = join(__dirname, '..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) return f === '__tests__' ? [] : files(p);
      return p.endsWith('.tsx') ? [p] : [];
    });
  const screens = files(SRC).filter((p) => !p.endsWith(join('components', 'ui.tsx')));

  it('screens use Button and Tap, never a bare Pressable or Touchable', () => {
    const bare = screens.filter((p) => /<(Pressable|Touchable\w+)\b/.test(readFileSync(p, 'utf8')));
    expect(bare).toEqual([]);
  });

  it('control names are fixed names, never built from data', () => {
    const names = screens.flatMap((p) => [...readFileSync(p, 'utf8').matchAll(/track=(?:"([^"]*)"|\{([^}]*)\})/g)].map((m) => m[1] ?? m[2]));
    expect(names.length).toBeGreaterThan(20);
    for (const n of names.filter((n) => n !== 'track')) {
      // A literal "area.control", or a choice between literals (a ternary of them, or `tab.${route.name}`).
      // (Other literals in a ternary, such as 'REJECT', are its condition.)
      const literals = n.match(/'[^']*'|"[^"]*"/g)?.map((l) => l.slice(1, -1)).filter((l) => l.includes('.')) ?? [n];
      expect(literals.length).toBeGreaterThan(0);
      for (const l of literals) expect(l).toMatch(/^[a-z_-]+\.[a-z_]+$/);
    }
  });
});
