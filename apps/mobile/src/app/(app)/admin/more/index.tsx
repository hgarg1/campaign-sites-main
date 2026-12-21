import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { ADMIN, AREA, SIGN } from '@campaignsites/design-tokens';
import { Button, Card, Chevron, Emoji, Heading, Screen, T, Tap } from '@/components/ui';
import { leaveAdmin, useAdminAccess } from '@/lib/admin-access';
import { useSession } from '@/lib/session';
import { deviceWord } from '@/lib/window-class';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * More, in the platform-admin workspace (MOB-29): the areas without a tab of
 * their own (the bar holds five), the account, back to the campaigns, and
 * signing this device out.
 */
export default function AdminMore() {
  const t = useTheme();
  const { me } = useAdminAccess();
  const can = new Set(me?.can ?? []);
  const { state, signOut } = useSession();
  const { organizations } = useWorkspace();
  const [busy, setBusy] = useState(false);
  if (state.status !== 'signedIn') return null;
  const { session } = state;

  return (
    <Screen>
      <Heading emoji="☰" kind="largeTitle">
        More
      </Heading>
      {can.has('websites') || can.has('builds') || can.has('releases') ? (
        <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
          {can.has('websites') ? (
            <Tap
              track="admin_more.websites"
              accessibilityRole="button"
              accessibilityLabel="Websites"
              accessibilityHint="Opens every website, to search them"
              onPress={() => router.push('/admin/more/websites')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3), minHeight: 56, paddingVertical: t.space(2) }}
            >
              {/* The row is the button: its words, not a heading inside it. */}
              <Emoji>{ADMIN.websites}</Emoji>
              <View style={{ flex: 1 }}>
                <T kind="headline">Websites</T>
              </View>
              <Chevron />
            </Tap>
          ) : null}
          {can.has('builds') ? (
            <Tap
              track="admin_more.builds"
              accessibilityRole="button"
              accessibilityLabel="Website builds"
              accessibilityHint="Opens websites’ latest builds"
              onPress={() => router.push('/admin/more/builds')}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: t.space(3),
                minHeight: 56,
                paddingVertical: t.space(2),
                borderTopWidth: can.has('websites') ? 1 : 0,
                borderTopColor: t.colors.border,
              }}
            >
              <Emoji>{ADMIN.builds}</Emoji>
              <View style={{ flex: 1 }}>
                <T kind="headline">Website builds</T>
              </View>
              <Chevron />
            </Tap>
          ) : null}
          {can.has('releases') ? (
            <Tap
              track="admin_more.releases"
              accessibilityRole="button"
              accessibilityLabel="App releases"
              accessibilityHint="Opens the app’s builds and store submissions"
              onPress={() => router.push('/admin/more/releases')}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: t.space(3),
                minHeight: 56,
                paddingVertical: t.space(2),
                borderTopWidth: can.has('websites') || can.has('builds') ? 1 : 0,
                borderTopColor: t.colors.border,
              }}
            >
              <Emoji>{ADMIN.mobile}</Emoji>
              <View style={{ flex: 1 }}>
                <T kind="headline">App releases</T>
              </View>
              <Chevron />
            </Tap>
          ) : null}
        </Card>
      ) : null}
      <Card>
        <Heading emoji={AREA.profile}>Account</Heading>
        <View style={{ gap: t.space(1) }}>
          {session.user.name ? <T>{session.user.name}</T> : null}
          <T tone="secondary">{session.user.email}</T>
          <T
            kind="footnote"
            tone="caption"
          >{`Signed in on this ${deviceWord()} with a passkey.`}</T>
        </View>
      </Card>
      <Button
        label={organizations.length > 0 ? 'Back to campaigns' : 'Leave platform admin'}
        track="admin_more.leave"
        emoji={AREA.organization}
        kind="secondary"
        onPress={leaveAdmin}
      />
      <Button
        label="Sign out"
        track="admin_more.sign_out"
        emoji={SIGN.signOut}
        kind="secondary"
        busy={busy}
        hint={`Signs this ${deviceWord()} out. Your other devices stay signed in.`}
        onPress={async () => {
          setBusy(true);
          await signOut();
        }}
      />
    </Screen>
  );
}
