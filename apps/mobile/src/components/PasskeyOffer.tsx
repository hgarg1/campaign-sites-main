import { useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Field, T } from './ui';
import { usePasskeySetup } from '@/lib/passkey-setup';
import { useTheme } from '@/theme/ThemeProvider';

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
        <T kind="headline">Passkey</T>
        <T tone="secondary">A passkey is set up. Next time, sign in with it instead of your password.</T>
      </Card>
    );
  }
  const alert = error ? (
    <T tone="danger" role="alert">
      {error}
    </T>
  ) : null;
  if (status === 'password' || (status === 'busy' && password)) {
    return (
      <Card>
        <T kind="headline">Confirm it’s you</T>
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
      <T kind="headline">Sign in without your password</T>
      <T tone="secondary">
        Add a passkey and sign in with Face ID, a fingerprint or this phone’s code. It works on campaign-sites.com too.
      </T>
      {alert}
      <View style={{ gap: t.space(2) }}>
        <Button label="Add a passkey" track={where === 'home' ? 'home.passkey_add' : 'more.passkey_add'} busy={status === 'busy'} onPress={() => void add()} />
        {where === 'home' ? <Button label="Not now" track="home.passkey_later" kind="secondary" disabled={status === 'busy'} onPress={dismiss} /> : null}
      </View>
    </Card>
  );
}
