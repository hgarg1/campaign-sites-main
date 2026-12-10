import { useState } from 'react';
import { Platform, View } from 'react-native';
import { SIGN } from '@campaignsites/design-tokens';
import { Button, Card, Field, Heading, T } from './ui';
import { usePasskeySetup } from '@/lib/passkey-setup';
import { useTheme } from '@/theme/ThemeProvider';
import { deviceWord } from '@/lib/window-class';

/**
 * Add a passkey. `where` "home" is the one-time offer after a password sign-in
 * (with Not now); "more" is the standing way to do it, and says when it's done.
 */
export function PasskeyOffer({ where }: { where: 'home' | 'more' }) {
  const t = useTheme();
  const { possible, status, error, add, cancel, dismiss } = usePasskeySetup();
  const [password, setPassword] = useState('');
  if (!possible || status === 'loading') return null;
  if (where === 'home' && (status === 'added' || status === 'dismissed')) return null;
  if (status === 'added') {
    return (
      <Card>
        <Heading emoji={SIGN.passkey}>Passkey</Heading>
        <T tone="secondary">A passkey is set up. Next time, sign in with it instead of your password.</T>
      </Card>
    );
  }
  const alert = error ? (
    <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
      {error}
    </Heading>
  ) : null;
  if (status === 'password' || (status === 'busy' && password)) {
    return (
      <Card>
        <Heading emoji={SIGN.verify}>Confirm it’s you</Heading>
        <T tone="secondary">You signed in a while ago. Enter your password to add a passkey.</T>
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => password && void add(password)}
        />
        {alert}
        <View style={{ gap: t.space(2) }}>
          <Button label="Continue" track="passkey.password_continue" busy={status === 'busy'} disabled={!password} onPress={() => void add(password)} />
          <Button
            label="Cancel"
            track="passkey.password_cancel"
            emoji={SIGN.close}
            kind="secondary"
            disabled={status === 'busy'}
            onPress={() => {
              setPassword('');
              cancel();
            }}
          />
        </View>
      </Card>
    );
  }
  return (
    <Card>
      <Heading emoji={SIGN.passkey}>Sign in without your password</Heading>
      <T tone="secondary">
        {Platform.OS === 'ios'
          ? deviceWord() === 'device'
            ? // The iPad app on a Mac: Touch ID or the Mac's password.
              'Add a passkey and sign in with Touch ID or this Mac’s password. It works on campaign-sites.com too.'
            : `Add a passkey and sign in with Face ID, Touch ID or this ${deviceWord() === 'phone' ? 'iPhone' : 'iPad'}’s passcode. It works on campaign-sites.com too.`
          : 'Add a passkey and sign in with your fingerprint, face or screen lock. It works on campaign-sites.com too.'}
      </T>
      {alert}
      <View style={{ gap: t.space(2) }}>
        <Button label="Add a passkey" track={where === 'home' ? 'home.passkey_add' : 'more.passkey_add'} emoji={SIGN.passkey} busy={status === 'busy'} onPress={() => void add()} />
        {where === 'home' ? <Button label="Not now" track="home.passkey_later" kind="secondary" disabled={status === 'busy'} onPress={dismiss} /> : null}
      </View>
    </Card>
  );
}
