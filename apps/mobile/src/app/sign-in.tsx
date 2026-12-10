import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, View, type TextInputInstance } from 'react-native';
import { Redirect } from 'expo-router';
import { SIGN } from '@campaignsites/design-tokens';
import { Button, Field, Heading, Screen, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { PasskeyCancelled, passkeysAvailable } from '@/lib/passkey';
import { useSession } from '@/lib/session';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Sign in with a passkey or a password: the web's rules (MOB-3). A passkey is
 * offered first where the phone supports one; an account that requires a
 * passkey is told so and offered it.
 */
export default function SignIn() {
  const t = useTheme();
  const { state, signInWithPassword, signInWithPasskey } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'password' | 'passkey' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  const canPasskey = passkeysAvailable();

  if (state.status === 'signedIn') return <Redirect href="/" />;
  const notice = state.status === 'signedOut' ? state.notice : undefined;

  const run = async (kind: 'password' | 'passkey') => {
    setError(null);
    if (kind === 'password' && (!email.trim() || !password)) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(kind);
    try {
      if (kind === 'password') await signInWithPassword(email, password);
      else await signInWithPasskey();
    } catch (e) {
      if (e instanceof PasskeyCancelled) return;
      if (e instanceof ApiError && e.code === 'passkey_required') {
        setError(canPasskey ? 'This account signs in with a passkey. Use “Sign in with a passkey”.' : 'This account signs in with a passkey, and this device can’t use one.');
      } else {
        setError(e instanceof Error ? e.message : 'Sign-in failed. Try again.');
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen style={{ paddingTop: t.space(12), maxWidth: 480, width: '100%', alignSelf: 'center' }}>
        <View style={{ gap: t.space(2) }}>
          <Heading emoji={SIGN.wave} kind="largeTitle">
            CampaignSites
          </Heading>
          <T tone="secondary">Sign in with the account you use at campaign-sites.com.</T>
        </View>

        {notice ? (
          <Heading emoji={SIGN.warning} kind="body" tone="warning" role="none">
            {notice}
          </Heading>
        ) : null}

        {canPasskey ? (
          <>
            <Button label="Sign in with a passkey" track="sign_in.passkey" emoji={SIGN.passkey} onPress={() => run('passkey')} busy={busy === 'passkey'} disabled={busy !== null} />
            <T kind="footnote" tone="caption" style={{ textAlign: 'center' }}>
              or use your password
            </T>
          </>
        ) : null}

        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          returnKeyType="next"
          onSubmitEditing={() => passwordRef.current?.focus()}
        />
        <Field
          ref={passwordRef}
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => run('password')}
        />

        {error ? (
          <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
            {error}
          </Heading>
        ) : null}

        <Button
          label="Sign in"
          track="sign_in.password"
          kind={canPasskey ? 'secondary' : 'primary'}
          onPress={() => run('password')}
          busy={busy === 'password'}
          disabled={busy !== null}
        />
        <T kind="footnote" tone="caption">
          Forgot your password? Reset it at campaign-sites.com.
        </T>
      </Screen>
    </KeyboardAvoidingView>
  );
}
