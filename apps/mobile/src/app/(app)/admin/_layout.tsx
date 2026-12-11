import { useEffect } from 'react';
import { ActivityIndicator, ScrollView } from 'react-native';
import { Tabs } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ADMIN, AREA, SIGN } from '@campaignsites/design-tokens';
import { TabEmoji, useTabBar } from '@/components/TabBar';
import { Button, Emoji, T, usePageStyle } from '@/components/ui';
import { leaveAdmin, useAdminAccess } from '@/lib/admin-access';
import { ADMIN_TAB_EMOJI } from '@/lib/emoji';
import { useAdminLock } from '@/lib/sensitive-lock';
import { deviceWord } from '@/lib/window-class';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

/**
 * The platform-admin workspace (plan §15, MOB-29): its own tabs, opened from
 * the campaign switcher by an account the server lets in (MOB-27). Whether it
 * may open is asked again each time; if the answer changes (the passkey was
 * revoked, the role lost the claim) the app goes back to the campaigns.
 *
 * Behind the device's lock: asked on opening unless unlocked in the last 2
 * minutes, again after 2 minutes away, and covered whenever the app isn't in
 * front. While locked its tabs aren't there at all: nothing fetched, nothing
 * a screen reader or a keyboard can reach. A device with no screen lock
 * doesn't open it.
 *
 * Its own theme: the brand's accent, never a campaign's colour, without
 * touching the campaign screens it was opened over.
 */
export default function AdminLayout() {
  return (
    <ThemeProvider>
      <AdminWorkspace />
    </ThemeProvider>
  );
}

function AdminWorkspace() {
  const t = useTheme();
  const { me, entry, reload } = useAdminAccess();
  // A tab for each area the role allows, as its story lands (MOB-30 on).
  const can = new Set(me?.can ?? []);
  const tab = (allowed: boolean) => (allowed ? {} : { href: null });
  const lock = useAdminLock();
  const { rail, screenOptions, screenListeners } = useTabBar('admin_tab');

  useEffect(() => {
    void reload();
  }, [reload]);

  // No longer let in: back to the campaigns (a dismiss, not a redirect, which would stack a second workspace).
  const gone = entry === 'hidden' || entry === 'needs_passkey';
  useEffect(() => {
    if (gone) leaveAdmin();
  }, [gone]);

  const mounted = lock.state === 'open' && entry === 'open';

  return (
    <SafeAreaView edges={[]} style={{ flex: 1, backgroundColor: t.colors.background }}>
      {mounted ? (
        <Tabs screenListeners={screenListeners} screenOptions={screenOptions}>
          <Tabs.Screen name="index" options={{ title: 'Overview', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={ADMIN_TAB_EMOJI.index} focused={focused} color={color} rail={rail} /> }} />
          <Tabs.Screen name="alerts" options={{ title: 'Alerts', ...tab(can.has('alerts')), tabBarIcon: ({ color, focused }) => <TabEmoji emoji={ADMIN_TAB_EMOJI.alerts} focused={focused} color={color} rail={rail} /> }} />
          <Tabs.Screen name="users" options={{ title: 'Users', ...tab(can.has('users')), tabBarIcon: ({ color, focused }) => <TabEmoji emoji={ADMIN_TAB_EMOJI.users} focused={focused} color={color} rail={rail} /> }} />
          <Tabs.Screen name="organizations" options={{ title: 'Organizations', ...tab(can.has('organizations')), tabBarIcon: ({ color, focused }) => <TabEmoji emoji={ADMIN_TAB_EMOJI.organizations} focused={focused} color={color} rail={rail} /> }} />
          <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={ADMIN_TAB_EMOJI.more} focused={focused} color={color} rail={rail} /> }} />
        </Tabs>
      ) : null}
      {!mounted || lock.hidden ? <LockCover lock={lock} loading={entry === 'loading' || gone} /> : null}
    </SafeAreaView>
  );
}

function LockCover({ lock, loading }: { lock: ReturnType<typeof useAdminLock>; loading: boolean }) {
  const t = useTheme();
  const page = usePageStyle(3);
  const back = <Button label="Back to campaigns" track="admin.lock_back" emoji={AREA.organization} kind="secondary" onPress={leaveAdmin} />;

  return (
    <SafeAreaView accessibilityViewIsModal style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.colors.background }}>
      {/* Scrolls, so Unlock and Back stay reachable at the largest text sizes. */}
      <ScrollView contentContainerStyle={[page, { flexGrow: 1, justifyContent: 'center', alignItems: 'center' }]}>
        {lock.state === 'open' ? (
          loading ? (
            <ActivityIndicator color={t.colors.accent} accessibilityLabel="Loading" />
          ) : (
            // Open but away: the app switcher's snapshot shows the workspace's mark and nothing else.
            <Emoji size={36}>{ADMIN.portal}</Emoji>
          )
        ) : lock.state === 'unprotected' ? (
          <>
            <Emoji size={36}>{SIGN.blocked}</Emoji>
            <T kind="headline" style={{ textAlign: 'center' }}>
              Platform admin needs a screen lock
            </T>
            <T tone="secondary" style={{ textAlign: 'center' }}>
              {`Set a passcode, Face ID or a fingerprint on this ${deviceWord()} to open it.`}
            </T>
            {back}
          </>
        ) : (
          // Stays as it is while the Face ID prompt is up (the app is briefly not in front), so focus isn't lost.
          <>
            <Emoji size={36}>{SIGN.locked}</Emoji>
            <T kind="headline" style={{ textAlign: 'center' }}>
              Platform admin is locked
            </T>
            <T tone="secondary" style={{ textAlign: 'center' }}>
              It locks after 2 minutes away from the app.
            </T>
            {lock.error ? (
              <T tone="danger" role="alert">
                {lock.error}
              </T>
            ) : null}
            <Button label="Unlock" track="admin.unlock" emoji={SIGN.unlocked} busy={lock.busy || lock.state === 'checking'} onPress={() => void lock.unlock()} />
            {back}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
