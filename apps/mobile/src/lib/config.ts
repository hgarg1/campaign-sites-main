import { Platform } from 'react-native';
import Constants from 'expo-constants';

const DEFAULT_API = 'https://campaign-sites.com';

/**
 * The web app this build talks to: EXPO_PUBLIC_API_URL per EAS environment,
 * production otherwise. https only, except a development build may use a local
 * http server. The web build is only a preview of the screens, served next to
 * the API it calls, so it uses its own origin.
 */
export function apiUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  const configured = (Constants.expoConfig?.extra as { apiUrl?: unknown } | undefined)?.apiUrl;
  if (typeof configured !== 'string') return DEFAULT_API;
  if (configured.startsWith('https://')) return configured;
  if (__DEV__ && configured.startsWith('http://')) return configured;
  return DEFAULT_API;
}

/** The passkey relying party: the web domain, so passkeys made on the web work here. */
export function rpId(): string {
  try {
    return new URL(apiUrl()).hostname;
  } catch {
    return 'campaign-sites.com';
  }
}
