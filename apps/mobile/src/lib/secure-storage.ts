/**
 * Where the session token lives: the phone's keychain / keystore
 * (expo-secure-store), readable only by this app and only after the phone is
 * first unlocked, and never backed up to another device.
 *
 * The web build exists only to preview screens during development; there the
 * values go to sessionStorage, which a real install never uses.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export async function readSecure(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.sessionStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key, OPTIONS);
}

/** Synchronous read, for choices needed before the first screen (crash reports). */
export function readSecureSync(key: string): string | null {
  if (Platform.OS === 'web') return globalThis.sessionStorage?.getItem(key) ?? null;
  return SecureStore.getItem(key, OPTIONS);
}

export async function writeSecure(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') return void globalThis.sessionStorage?.setItem(key, value);
  await SecureStore.setItemAsync(key, value, OPTIONS);
}

export async function deleteSecure(key: string): Promise<void> {
  if (Platform.OS === 'web') return void globalThis.sessionStorage?.removeItem(key);
  await SecureStore.deleteItemAsync(key, OPTIONS);
}
