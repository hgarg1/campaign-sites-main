import { useCallback, useState } from 'react';
import { Linking, ScrollView, Switch, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { NotificationSettings } from '@campaignsites/api-types';
import { AREA, SIGN } from '@campaignsites/design-tokens';
import { Button, Card, Heading, T, usePageStyle } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { GROUP_EMOJI } from '@/lib/emoji';
import { failedWith, isRefusal, useLiveRefresh, type Loader } from '@/lib/live-load';
import { NOTIFICATION_GROUPS as GROUPS } from '@/lib/notification-kinds';
import { currentPushState, type PushState } from '@/lib/push';
import { useSession } from '@/lib/session';
import { track } from '@/lib/telemetry';
import { useTheme } from '@/theme/ThemeProvider';
import { deviceWord } from '@/lib/window-class';

type Load = { status: 'loading' } | { status: 'ready'; settings: NotificationSettings } | { status: 'error'; message: string };

/**
 * Notification preferences (MOB-15): push to the person's phones on or off,
 * and each kind on or off. They are the person's, wherever they sign in: the
 * same settings as on the web. A change is shown at once and undone if the
 * server refuses it.
 */
export default function NotificationPreferences() {
  const t = useTheme();
  const page = usePageStyle();
  const { api } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [error, setError] = useState<string | null>(null);
  const [phone, setPhone] = useState<PushState | null>(null);
  /** Changes on their way to the server: a toggle shown before it is saved. */
  const [saving, setSaving] = useState(0);

  const fetchIt = useCallback<Loader>(
    async (quiet, held) => {
      try {
        const settings = await api.get<NotificationSettings>('/api/notifications/settings');
        if (quiet && held()) return 'held';
        setLoad({ status: 'ready', settings });
        return 'ok';
      } catch (e) {
        if (quiet && held()) return 'held';
        // A quiet refresh keeps what is shown, unless the server refused it.
        setLoad((prev) => (prev.status === 'ready' && quiet && !isRefusal(e) ? prev : { status: 'error', message: e instanceof Error ? e.message : 'Could not load your notification settings.' }));
        return failedWith(e);
      }
    },
    [api],
  );

  // PUSH-10: loaded on coming to it, then looked at again slowly while in front (a change on the
  // web, or on another phone); never over a toggle that is still being saved. It listens for no
  // topic: the settings route publishes the person's notifications topic, which every new
  // notification also does, and the web's settings page doesn't listen either.
  const follow = useLiveRefresh([], fetchIt, { key: 'notification-settings', paused: saving > 0, cadence: 'slow' });
  const fetchSettings = follow.refresh;

  // On focus: coming back from the phone's settings may have changed its permission.
  useFocusEffect(
    useCallback(() => {
      void currentPushState(api)
        .then(setPhone)
        .catch(() => setPhone(null));
    }, [api]),
  );

  const change = async (next: Partial<NotificationSettings>) => {
    if (load.status !== 'ready') return;
    const before = load.settings;
    setLoad({ status: 'ready', settings: { ...before, ...next } });
    setError(null);
    setSaving((n) => n + 1);
    try {
      const saved = await api.patch<NotificationSettings>('/api/notifications/settings', next);
      setLoad({ status: 'ready', settings: saved });
    } catch (e) {
      setLoad({ status: 'ready', settings: before });
      setError(e instanceof Error ? e.message : 'That change wasn’t saved. Try again.');
    } finally {
      setSaving((n) => n - 1);
    }
  };

  const setType = (type: string, on: boolean) => {
    if (load.status !== 'ready') return;
    track('settings.notification_type', { type, on });
    const off = new Set(load.settings.disabledTypes);
    if (on) off.delete(type);
    else off.add(type);
    void change({ disabledTypes: [...off] });
  };

  return (
    <ScrollView style={{ backgroundColor: t.colors.background }} contentContainerStyle={page}>
      {error ? (
        <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
          {error}
        </Heading>
      ) : null}
      {load.status === 'loading' ? (
        <Loading shape="rows" count={5} label="Loading notification settings" />
      ) : load.status === 'error' ? (
        <View style={{ gap: t.space(2) }}>
          <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
            {load.message}
          </Heading>
          <Button label="Try again" track="settings.notifications_retry" emoji={SIGN.retry} kind="secondary" onPress={() => void fetchSettings()} />
        </View>
      ) : (
        <>
          <Card>
            <Heading emoji={AREA.mobileApp}>Your devices</Heading>
            <Toggle
              label="Push notifications"
              value={load.settings.push}
              onChange={(on) => {
                track('settings.push', { on });
                void change({ push: on });
              }}
            />
            <T kind="footnote" tone="caption">
              To every phone and tablet you’re signed in on. You’ll still see everything in Activity.
            </T>
            {phone === 'denied' && load.settings.push ? (
              <View style={{ gap: t.space(2) }}>
                <Heading emoji={SIGN.offline} kind="body" tone="warning" role="none">
                  {`Notifications are off for CampaignSites in this ${deviceWord()}’s settings, so it gets none.`}
                </Heading>
                <Button label="Open settings" track="settings.phone_settings" emoji={AREA.settings} kind="secondary" onPress={() => void Linking.openSettings()} />
              </View>
            ) : null}
          </Card>
          {GROUPS.map((g) => (
            <View key={g.title} style={{ gap: t.space(2) }}>
              <Heading emoji={GROUP_EMOJI[g.title] ?? AREA.notifications}>{g.title}</Heading>
              <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
                {g.types.map(([type, label]) => (
                  <Toggle key={type} label={label} value={!load.settings.disabledTypes.includes(type)} onChange={(on) => setType(type, on)} />
                ))}
              </Card>
            </View>
          ))}
          <T kind="footnote" tone="caption">
            A kind you turn off isn’t sent anywhere: not to your devices, Activity or the web.
          </T>
        </>
      )}
    </ScrollView>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (on: boolean) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3), minHeight: 48 }}>
      <View style={{ flex: 1 }}>
        <T>{label}</T>
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: t.colors.accent, false: t.colors.border }} />
    </View>
  );
}
