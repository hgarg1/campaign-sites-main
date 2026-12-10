/**
 * Usage analytics (PostHog) and crash reports (Sentry).
 *
 * Both are off unless the build sets their keys, as EAS environment variables:
 *   EXPO_PUBLIC_POSTHOG_KEY   PostHog project token (phc_…); EXPO_PUBLIC_POSTHOG_HOST
 *                             optionally (default the US cloud)
 *   EXPO_PUBLIC_SENTRY_DSN    Sentry project DSN
 * and both stop when the person turns "Share usage and crash reports" off in
 * More. The choice is read before anything starts; when it is off, Sentry is
 * not started at all (so native crashes are not sent either).
 *
 * What is sent, and nothing else:
 *   $screen       a screen opened: its route pattern ("proposal/[id]"), never an id
 *   screen_time   how long a screen was in front (seconds), when it is left or
 *                 the app goes to the background
 *   tap           a control used: a fixed name chosen in the code ("vote.approve"),
 *                 never its label or anything typed, and the screen it is on
 *   registered with each event: the role in the open workspace, the theme, the
 *                 text size bucket, the window's size class (compact, medium,
 *                 expanded; updated as it is resized or rotated) and the form
 *                 factor (phone, tablet; desktop for the iPad app on a Mac,
 *                 unknown when the device doesn't say)
 * Never names, emails, organization or site names, ids, or what was typed. No
 * person profile and no location lookup: the install has a random id, which is
 * reset when someone signs out. Crash reports carry the stack, the device and
 * the last screens and taps as breadcrumbs; no user, no console output.
 */
import { AppState, Platform, type AppStateStatus, type NativeEventSubscription } from 'react-native';
import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import { deleteSecure, readSecureSync, writeSecure } from '@/lib/secure-storage';

/** The part of the PostHog client this module uses (a fake in tests). */
export type UsageClient = {
  capture(event: string, properties?: Record<string, string | number | boolean | null>): void;
  screen(name: string, properties?: Record<string, string | number | boolean | null>): Promise<void> | void;
  register(properties: Record<string, string | number | boolean | null>): Promise<void> | void;
  reset(): void;
  optIn(): Promise<void> | void;
  optOut(): Promise<void> | void;
  flush(): Promise<void> | void;
};

const CHOICE_KEY = 'telemetry-choice';
/** A screen left open longer than this (a phone set down) counts as this long. */
const MAX_SECONDS = 30 * 60;

let client: UsageClient | null = null;
let sharing: boolean | null = null;
let crashReports = false;
let current: { name: string; since: number } | null = null;
let paused = false;
let appState: NativeEventSubscription | null = null;
/** Properties described before PostHog was ready, sent once it is. */
let described: Record<string, string | null> = {};

export const telemetryKeys = {
  posthog: process.env.EXPO_PUBLIC_POSTHOG_KEY,
  posthogHost: process.env.EXPO_PUBLIC_POSTHOG_HOST,
  sentry: process.env.EXPO_PUBLIC_SENTRY_DSN,
};

/** Whether this build reports anything at all (keys set, and not the web preview). */
export function telemetryAvailable(): boolean {
  return Platform.OS !== 'web' && Boolean(telemetryKeys.posthog || telemetryKeys.sentry);
}

function environment(): string {
  const configured = (Constants.expoConfig?.extra as { environment?: unknown } | undefined)?.environment;
  return typeof configured === 'string' ? configured : __DEV__ ? 'development' : 'production';
}

function readChoice(): boolean {
  if (sharing === null) {
    try {
      sharing = readSecureSync(CHOICE_KEY) !== 'off';
    } catch {
      sharing = false;
    }
  }
  return sharing;
}

/**
 * Crash reports. Called as the app's code loads, so a crash while it starts is
 * caught. Not started when the person has turned sharing off.
 */
export function initCrashReports(dsn = telemetryKeys.sentry): boolean {
  if (!dsn || Platform.OS === 'web' || crashReports || !readChoice()) return crashReports;
  Sentry.init({
    dsn,
    environment: environment(),
    sendDefaultPii: false,
    tracesSampleRate: 0,
    // Sessions would be sent apart from beforeSend; only crashes and errors go.
    enableAutoSessionTracking: false,
    beforeSend: (event) => {
      if (sharing !== true) return null;
      delete event.user;
      delete event.request;
      return event;
    },
    // Console output can hold anything, and touch breadcrumbs carry accessibility
    // labels (which can hold names); taps arrive from track() by fixed name.
    beforeBreadcrumb: (crumb) => (crumb.category === 'console' || crumb.category === 'touch' ? null : crumb),
  });
  crashReports = true;
  return true;
}

/** Report an error that a screen caught and showed (the app kept running). */
export function reportError(error: unknown): void {
  if (crashReports && sharing === true) Sentry.captureException(error);
}

function makeClient(): UsageClient | null {
  const key = telemetryKeys.posthog;
  if (!key || Platform.OS === 'web') return null;
  // Loaded only when configured: the module touches native storage as it loads.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PostHog } = require('posthog-react-native') as typeof import('posthog-react-native');
  return new PostHog(key, {
    host: telemetryKeys.posthogHost || 'https://us.i.posthog.com',
    personProfiles: 'never',
    disableGeoip: true,
    captureAppLifecycleEvents: true,
    enableSessionReplay: false,
    preloadFeatureFlags: false,
    sendFeatureFlagEvent: false,
  });
}

function send(fn: (c: UsageClient) => unknown): void {
  if (!client || sharing !== true) return;
  try {
    void fn(client);
  } catch {
    // Analytics never breaks the app.
  }
}

function onAppState(next: AppStateStatus, now = Date.now()): void {
  if (next === 'active') {
    if (paused && current) current = { name: current.name, since: now };
    paused = false;
    return;
  }
  if (paused) return;
  closeScreen(now);
  paused = true;
  send((c) => c.flush());
}

/**
 * Start: read the person's choice, connect PostHog (when configured) and follow
 * the app going to the background. `client` replaces PostHog (tests).
 */
export async function startTelemetry(options: { client?: UsageClient | null } = {}): Promise<void> {
  readChoice();
  client = options.client !== undefined ? options.client : makeClient();
  if (client) await (sharing ? client.optIn() : client.optOut());
  // What happened while starting: the properties, and the screen already open.
  if (Object.keys(described).length) send((c) => c.register(described));
  const open = current;
  if (open) send((c) => c.screen(open.name));
  appState?.remove();
  appState = AppState.addEventListener('change', (s) => onAppState(s));
}

/** Whether the person shares usage and crash reports (true until they turn it off). */
export function sharingUsage(): boolean {
  return sharing !== false;
}

export async function setSharingUsage(on: boolean): Promise<void> {
  if (on) await deleteSecure(CHOICE_KEY);
  else await writeSecure(CHOICE_KEY, 'off');
  if (!on) closeScreen(Date.now());
  sharing = on;
  if (client) await (on ? client.optIn() : client.optOut());
  // Whatever changed while sharing was off (a rotation, a new theme) is current again.
  if (on && Object.keys(described).length) send((c) => c.register(described));
  if (!on && crashReports) {
    crashReports = false;
    await Sentry.close();
  }
  if (on) initCrashReports();
  if (on && current) current = { name: current.name, since: Date.now() };
}

function closeScreen(now: number): void {
  if (!current || paused) return;
  const seconds = Math.min(MAX_SECONDS, Math.round((now - current.since) / 100) / 10);
  const name = current.name;
  if (seconds >= 0.5) send((c) => c.capture('screen_time', { screen: name, seconds }));
}

/** A screen came to the front. `name` is its route pattern. */
export function screenView(name: string, now = Date.now()): void {
  if (current?.name === name) return;
  closeScreen(now);
  current = { name, since: now };
  if (crashReports) Sentry.addBreadcrumb({ category: 'navigation', message: name, level: 'info' });
  send((c) => c.screen(name));
}

/** A control was used. `control` is a fixed name ("sites.share"), never a label. */
export function track(control: string, extra?: Record<string, string | number | boolean>): void {
  if (crashReports) Sentry.addBreadcrumb({ category: 'ui.tap', message: control, level: 'info' });
  send((c) => c.capture('tap', { control, screen: current?.name ?? null, ...extra }));
}

/** Properties sent with every later event. Only low-cardinality, non-personal values. */
export function describeUse(props: {
  workspace_role?: string | null;
  theme?: string;
  text_size?: string;
  window_class?: string;
  form_factor?: string;
}): void {
  const clean = Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined)) as Record<string, string | null>;
  described = { ...described, ...clean };
  send((c) => c.register(clean));
}

/**
 * Someone signed out: the next person on this device gets a new random id.
 * Their role goes; what describes the device (theme, text size, window,
 * form factor) is registered again, as PostHog's reset clears it too.
 */
export function resetTelemetry(): void {
  closeScreen(Date.now());
  current = null;
  const { workspace_role: _role, ...device } = described;
  void _role;
  described = device;
  send((c) => c.reset());
  if (Object.keys(device).length) send((c) => c.register(device));
}

/**
 * A route's segments as a screen name: groups dropped, dynamic segments kept as
 * their pattern ("proposal/[id]"), so ids never leave the phone.
 */
export function screenName(segments: readonly string[]): string {
  const parts = segments.filter((s) => !(s.startsWith('(') && s.endsWith(')')));
  return parts.length ? parts.join('/') : 'home';
}

/** The text-size bucket of the phone's font scale. */
export function textSize(fontScale: number): string {
  if (fontScale < 0.95) return 'small';
  if (fontScale <= 1.05) return 'default';
  if (fontScale <= 1.5) return 'large';
  return 'largest';
}

/** Tests only: forget everything. */
export function resetTelemetryForTests(): void {
  appState?.remove();
  appState = null;
  client = null;
  sharing = null;
  crashReports = false;
  current = null;
  paused = false;
  described = {};
}
export const __test = { onAppState };
