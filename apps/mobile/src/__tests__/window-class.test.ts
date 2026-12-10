/**
 * MOB-19: the window's size class and the form factor, which every analytics
 * event carries (src/lib/window-class.ts, plan §14.2).
 */
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { describeUse, resetTelemetry, resetTelemetryForTests, setSharingUsage, startTelemetry, type UsageClient } from '@/lib/telemetry';
import { deviceWord, formFactor, onIPad, windowClass } from '@/lib/window-class';

jest.mock('@/lib/secure-storage', () => ({
  readSecure: jest.fn(async () => null),
  readSecureSync: jest.fn(() => null),
  writeSecure: jest.fn(async () => undefined),
  deleteSecure: jest.fn(async () => undefined),
}));

it('uses Material’s window size classes, by width', () => {
  expect([320, 375, 599, 600, 744, 839, 840, 1024, 1366].map(windowClass)).toEqual([
    'compact', 'compact', 'compact', 'medium', 'medium', 'medium', 'expanded', 'expanded', 'expanded',
  ]);
});

it('names the device: an iPad is a tablet even running the iPhone app', () => {
  expect(formFactor(Device.DeviceType.PHONE, false)).toBe('phone');
  expect(formFactor(Device.DeviceType.TABLET, false)).toBe('tablet');
  expect(formFactor(Device.DeviceType.PHONE, true)).toBe('tablet');
  expect(formFactor(Device.DeviceType.DESKTOP, false)).toBe('desktop');
  // The iPad app on a Mac: an iPad interface, on a desktop.
  expect(formFactor(Device.DeviceType.DESKTOP, true)).toBe('desktop');
  expect(formFactor(null, false)).toBe('unknown');
});

it('knows an iPad by its hardware model, even running the iPhone app', () => {
  const os = Platform.OS;
  Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  try {
    expect(onIPad('iPad13,4')).toBe(true);
    expect(onIPad('iPhone15,2')).toBe(false);
    expect(onIPad(null)).toBe(false);
  } finally {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  }
  expect(onIPad('iPad13,4')).toBe(os === 'ios');
});

it('calls the device by its name in sentences', () => {
  expect(deviceWord('tablet', 'ios')).toBe('iPad');
  expect(deviceWord('tablet', 'android')).toBe('tablet');
  expect(deviceWord('phone', 'ios')).toBe('phone');
  expect(deviceWord('unknown', 'android')).toBe('phone');
  expect(deviceWord('desktop', 'ios')).toBe('device');
});

function fake() {
  const calls: unknown[] = [];
  const client: UsageClient = {
    capture: () => undefined,
    screen: () => undefined,
    register: (p) => void calls.push(['register', p]),
    reset: () => void calls.push(['reset']),
    optIn: () => undefined,
    optOut: () => undefined,
    flush: () => undefined,
  };
  return { client, calls };
}

beforeEach(() => resetTelemetryForTests());

it('sends both with every later event, and the new class when the window changes', async () => {
  const { client, calls } = fake();
  describeUse({ window_class: 'compact', form_factor: 'tablet' });
  await startTelemetry({ client });
  describeUse({ window_class: 'expanded' });
  expect(calls).toEqual([['register', { window_class: 'compact', form_factor: 'tablet' }], ['register', { window_class: 'expanded' }]]);
});

it('keeps describing the device for the next person after sign-out, without the last one’s role', async () => {
  const { client, calls } = fake();
  describeUse({ window_class: 'medium', form_factor: 'tablet', workspace_role: 'OWNER' });
  await startTelemetry({ client });
  calls.length = 0;
  resetTelemetry();
  expect(calls).toEqual([['reset'], ['register', { window_class: 'medium', form_factor: 'tablet' }]]);
});

it('sends what changed while sharing was off once it is back on', async () => {
  const { client, calls } = fake();
  describeUse({ window_class: 'medium', form_factor: 'tablet' });
  await startTelemetry({ client });
  await setSharingUsage(false);
  describeUse({ window_class: 'expanded' });
  calls.length = 0;
  await setSharingUsage(true);
  expect(calls).toEqual([['register', { window_class: 'expanded', form_factor: 'tablet' }]]);
});
