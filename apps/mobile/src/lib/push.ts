/**
 * Push notifications (docs/MOBILE_APP_PLAN.md §5.1, §5.5): asked for in
 * context, on Activity, never at launch. The Expo push token goes to the web
 * app on this phone's device row (PUT /api/mobile/push-token); signing out
 * ends that device, so its pushes stop with it.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import type { PushTokenRequest } from '@campaignsites/api-types';
import { ApiError, type Api } from './api';
import { live } from './live';
import { topicsFor } from './notification-link';

/**
 * - unsupported: the web preview; there is no push there.
 * - unconfigured: a build without an Expo project id (app.config.ts), which cannot get a token.
 * - off: not asked yet. denied: refused; only the phone's settings can change it now.
 * - on: allowed, and this phone's token is registered.
 */
export type PushState = 'unsupported' | 'unconfigured' | 'off' | 'denied' | 'on';

export function pushProjectId(): string | null {
  const id = (Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined)?.eas?.projectId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Show a push that arrives while the app is open, as a banner, without a sound. */
export function configureForeground(): void {
  if (Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

/**
 * PUSH-10: a push that arrives while the app is open also refreshes the screen showing what it is
 * about, through the live socket's listeners (`live.deliverLocal`, which leaves out what the socket
 * brought already). What the push shows is unchanged. Returns the way to stop.
 */
export function refreshOnArrival(deliver: (changed: string[]) => void = (changed) => live.deliverLocal(changed)): () => void {
  if (Platform.OS === 'web') return () => undefined;
  const sub = Notifications.addNotificationReceivedListener((n) => deliver(topicsFor(undefined, n.request.content.data)));
  return () => sub.remove();
}

async function register(api: Api): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Campaign updates', importance: AndroidImportance.HIGH });
  }
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: pushProjectId()! });
  const body: PushTokenRequest = { token };
  await api.put('/api/mobile/push-token', body);
}

/** Where this phone stands, without asking. If allowed, (re)registers the token, which can change. */
export async function currentPushState(api: Api): Promise<PushState> {
  if (Platform.OS === 'web') return 'unsupported';
  if (!pushProjectId()) return 'unconfigured';
  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted) {
    await register(api);
    return 'on';
  }
  return permission.canAskAgain ? 'off' : 'denied';
}

/** Ask (the system prompt), and register on yes. Throws ApiError when the server refuses the token. */
export async function enablePush(api: Api): Promise<PushState> {
  if (Platform.OS === 'web') return 'unsupported';
  if (!pushProjectId()) return 'unconfigured';
  const permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return permission.canAskAgain ? 'off' : 'denied';
  await register(api);
  return 'on';
}

export function pushErrorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return 'Notifications could not be turned on. Try again.';
}
