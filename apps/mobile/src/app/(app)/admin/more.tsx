import { useState } from 'react';
import { View } from 'react-native';
import { AREA, SIGN } from '@campaignsites/design-tokens';
import { Button, Card, Heading, Screen, T } from '@/components/ui';
import { leaveAdmin } from '@/lib/admin-access';
import { useSession } from '@/lib/session';
import { deviceWord } from '@/lib/window-class';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/** More, in the platform-admin workspace (MOB-29): the account, back to the campaigns, and signing this device out. */
export default function AdminMore() {
  const t = useTheme();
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
