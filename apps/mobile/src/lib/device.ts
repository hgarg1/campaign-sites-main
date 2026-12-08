import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import type { MobileDeviceInput } from '@campaignsites/api-types';

/** What the app tells the server about this phone at sign-in; shown in the person's device list. */
export function deviceInput(previousDeviceId?: string | null): MobileDeviceInput {
  return {
    // The web preview build stands in for Android; only phones are real devices.
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    name: Device.deviceName?.slice(0, 80) ?? undefined,
    appVersion: Application.nativeApplicationVersion ?? undefined,
    ...(previousDeviceId ? { previousDeviceId } : {}),
  };
}
