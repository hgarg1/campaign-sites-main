import { useState } from 'react';
import { Switch, View } from 'react-native';
import { router } from 'expo-router';
import { AREA, SIGN } from '@campaignsites/design-tokens';
import { Button, Card, Chevron, Emoji, Heading, Screen, T, Tap } from '@/components/ui';
import { PasskeyOffer } from '@/components/PasskeyOffer';
import { useWorkspace } from '@/lib/workspace';
import { useSession } from '@/lib/session';
import { setSharingUsage, sharingUsage, telemetryAvailable } from '@/lib/telemetry';
import { useTheme } from '@/theme/ThemeProvider';
import { deviceWord } from '@/lib/window-class';

/** More: the account, notification preferences, a passkey, usage sharing, and signing this phone out. */
export default function More() {
  const t = useTheme();
  const { state, signOut } = useSession();
  const { current, overview } = useWorkspace();
  const role = overview.status === 'ready' && overview.data.organization.id === current?.id ? overview.data.organization.role : null;
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(sharingUsage);
  if (state.status !== 'signedIn') return null;
  const { session } = state;

  return (
    <Screen>
      <Heading emoji="☰" kind="largeTitle">
        More
      </Heading>
      <Card>
        <Heading emoji={AREA.profile}>Account</Heading>
        <View style={{ gap: t.space(1) }}>
          {session.user.name ? <T>{session.user.name}</T> : null}
          <T tone="secondary">{session.user.email}</T>
          <T kind="footnote" tone="caption">
            {`Signed in on this ${deviceWord()} with ${session.signedInWith === 'passkey' ? 'a passkey' : 'a password'}.`}
          </T>
        </View>
      </Card>
      <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
        <Tap
          track="more.team"
          accessibilityLabel="Team"
          accessibilityHint="See who is on this campaign; owners and admins invite and manage people"
          onPress={() => router.push('/team')}
          style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: t.space(3) }}
        >
          <Emoji>{AREA.team}</Emoji>
          <View style={{ flex: 1 }}>
            <T>Team</T>
          </View>
          <Chevron />
        </Tap>
        {role === 'OWNER' || role === 'ADMIN' ? (
          <>
            <View style={{ height: 1, backgroundColor: t.colors.border }} />
            <Tap
              track="more.contributions"
              accessibilityLabel="Contributions"
              accessibilityHint={`What came in, behind this ${deviceWord()}'s lock`}
              onPress={() => router.push('/contributions')}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: t.space(3) }}
            >
              <Emoji>{AREA.contributions}</Emoji>
              <View style={{ flex: 1 }}>
                <T>Contributions</T>
              </View>
              <Chevron />
            </Tap>
          </>
        ) : null}
        <View style={{ height: 1, backgroundColor: t.colors.border }} />
        <Tap
          track="more.notifications"
          accessibilityLabel="Notifications"
          accessibilityHint="Choose what you're told about, and whether it's pushed to your devices"
          onPress={() => router.push('/settings/notifications')}
          style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: t.space(3) }}
        >
          <Emoji>{AREA.notifications}</Emoji>
          <View style={{ flex: 1 }}>
            <T>Notifications</T>
          </View>
          <Chevron />
        </Tap>
      </Card>
      <PasskeyOffer where="more" />
      {telemetryAvailable() ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3) }}>
            <View style={{ flex: 1 }}>
              <Heading emoji={AREA.analytics} role="none">
                Share usage and crash reports
              </Heading>
            </View>
            <Switch
              accessibilityLabel="Share usage and crash reports"
              value={sharing}
              onValueChange={(on) => {
                setSharing(on);
                void setSharingUsage(on);
              }}
              trackColor={{ true: t.colors.accent, false: t.colors.border }}
            />
          </View>
          <T kind="footnote" tone="caption">
            Which screens and buttons are used, for how long, and what went wrong when the app fails. Never names, messages,
            or anything you type.
          </T>
        </Card>
      ) : null}
      <Button
        label="Sign out"
        track="more.sign_out"
        emoji={SIGN.signOut}
        kind="secondary"
        busy={busy}
        hint={`Signs this ${deviceWord()} out. Your other devices stay signed in.`}
        onPress={async () => {
          setBusy(true);
          await signOut();
        }}
      />
      <T kind="footnote" tone="caption">
        {`You can also sign this ${deviceWord()} out from your profile at campaign-sites.com.`}
      </T>
    </Screen>
  );
}
