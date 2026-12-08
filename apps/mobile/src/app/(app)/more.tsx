import { useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Screen, T } from '@/components/ui';
import { useSession } from '@/lib/session';
import { useTheme } from '@/theme/ThemeProvider';

/** More: the account, and signing this phone out. */
export default function More() {
  const t = useTheme();
  const { state, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  if (state.status !== 'signedIn') return null;
  const { session } = state;

  return (
    <Screen>
      <T kind="largeTitle" role="header">
        More
      </T>
      <Card>
        <T kind="headline">Account</T>
        <View style={{ gap: t.space(1) }}>
          {session.user.name ? <T>{session.user.name}</T> : null}
          <T tone="secondary">{session.user.email}</T>
          <T kind="footnote" tone="caption">
            Signed in on this phone with {session.signedInWith === 'passkey' ? 'a passkey' : 'a password'}.
          </T>
        </View>
      </Card>
      <Button
        label="Sign out"
        kind="secondary"
        busy={busy}
        hint="Signs this phone out. Your other devices stay signed in."
        onPress={async () => {
          setBusy(true);
          await signOut();
        }}
      />
      <T kind="footnote" tone="caption">
        You can also sign this phone out from your profile at campaign-sites.com.
      </T>
    </Screen>
  );
}
