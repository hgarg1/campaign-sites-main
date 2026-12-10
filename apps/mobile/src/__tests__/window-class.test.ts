/**
 * MOB-19: the window's size class and the form factor, which every analytics
 * event carries (src/lib/window-class.ts, plan §14.2).
 */
import * as Device from 'expo-device';
import { describeUse, resetTelemetryForTests, startTelemetry, type UsageClient } from '@/lib/telemetry';
import { formFactor, windowClass } from '@/lib/window-class';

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
  expect(formFactor(null, false)).toBe('unknown');
});

it('sends both with every later event, and the new class when the window changes', async () => {
  resetTelemetryForTests();
  const calls: unknown[] = [];
  const client: UsageClient = {
    capture: () => undefined,
    screen: () => undefined,
    register: (p) => void calls.push(p),
    reset: () => undefined,
    optIn: () => undefined,
    optOut: () => undefined,
    flush: () => undefined,
  };
  describeUse({ window_class: 'compact', form_factor: 'tablet' });
  await startTelemetry({ client });
  describeUse({ window_class: 'expanded' });
  expect(calls).toEqual([{ window_class: 'compact', form_factor: 'tablet' }, { window_class: 'expanded' }]);
});
