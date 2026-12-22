import { useEffect, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { configureForeground, currentPushState, refreshOnArrival } from '@/lib/push';
import { targetFor } from '@/lib/notification-link';
import { useOpenTarget } from '@/lib/open-target';
import { useSession } from '@/lib/session';

configureForeground();

/**
 * Native only (not the web preview). A tapped push opens its item, also when
 * it launched the app. If notifications are allowed, the token is registered
 * again on each sign-in, since a phone's token can change. PUSH-10: one that
 * arrives while the app is open refreshes the screen showing its item.
 */
export function PushRouter() {
  const { api } = useSession();
  const openTarget = useOpenTarget();
  const response = Notifications.useLastNotificationResponse();
  const [handled, setHandled] = useState<string | null>(null);

  useEffect(() => {
    void currentPushState(api).catch(() => undefined);
  }, [api]);

  useEffect(() => refreshOnArrival(), []);

  const id = response?.notification.request.identifier ?? null;
  useEffect(() => {
    if (!response || !id || id === handled) return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    setHandled(id); // eslint-disable-line react-hooks/set-state-in-effect -- once per push; the effect reacts to an outside event
    // Handled once: a later sign-in (perhaps someone else's) must not open it again.
    Notifications.clearLastNotificationResponse();
    const target = targetFor(undefined, response.notification.request.content.data);
    if (target) openTarget(target);
  }, [response, id, handled, openTarget]);

  return null;
}
